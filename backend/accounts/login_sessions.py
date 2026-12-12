from datetime import timedelta
from secrets import token_hex

from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import APIException, AuthenticationFailed, PermissionDenied
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.serializers import TokenObtainSerializer, TokenRefreshSerializer
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.tokens import RefreshToken, UntypedToken

from .models import ActiveLoginSession, CustomUser


SESSION_CLAIM = 'login_session'
SESSION_IDLE_LIMIT = timedelta(hours=2)
SESSION_TOUCH_INTERVAL = timedelta(minutes=5)


class AccountAlreadySignedIn(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = {
        'code': 'ACCOUNT_ALREADY_SIGNED_IN',
        'error': 'Your account is already signed in on another device or browser.',
    }


def session_is_active(user_id, session_key, *, touch=False):
    if not session_key:
        return False

    now = timezone.now()
    active = ActiveLoginSession.objects.filter(
        user_id=user_id, session_key=session_key, expires_at__gt=now,
    )
    if not touch:
        return active.exists()

    expires_at = active.values_list('expires_at', flat=True).first()
    if expires_at is None:
        return False
    new_expiry = now + SESSION_IDLE_LIMIT
    if new_expiry - expires_at >= SESSION_TOUCH_INTERVAL:
        active.filter(expires_at=expires_at).update(expires_at=new_expiry)
    return True


@transaction.atomic
def issue_login_tokens(user):
    # Lock the user even when there is no session row yet, so only one login wins.
    locked_user = CustomUser.objects.select_for_update(no_key=True).only('password', 'is_active').get(pk=user.pk)
    if not locked_user.is_active or locked_user.password != user.password:
        raise AuthenticationFailed('Sign in again with your current credentials.')
    session = ActiveLoginSession.objects.select_for_update().filter(user=user).first()
    now = timezone.now()
    if session is not None and session.expires_at > now:
        raise AccountAlreadySignedIn()

    session_key = token_hex(16)
    ActiveLoginSession.objects.update_or_create(
        user=user, defaults={'session_key': session_key, 'expires_at': now + SESSION_IDLE_LIMIT},
    )
    refresh = RefreshToken.for_user(user)
    refresh[SESSION_CLAIM] = session_key
    return {'access': str(refresh.access_token), 'refresh': str(refresh)}


@transaction.atomic
def end_login_session(raw_refresh):
    # A recently rotated refresh can still prove which session the browser owns.
    token = UntypedToken(raw_refresh)
    if token.get(api_settings.TOKEN_TYPE_CLAIM) != RefreshToken.token_type:
        raise TokenError('A refresh token is required.')

    ActiveLoginSession.objects.filter(
        user_id=token[api_settings.USER_ID_CLAIM], session_key=token.get(SESSION_CLAIM),
    ).delete()
    RefreshToken(raw_refresh, verify=False).blacklist()


class SessionJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if not session_is_active(user.pk, validated_token.get(SESSION_CLAIM), touch=True):
            raise AuthenticationFailed('Your session ended. Sign in again.', code='session_ended')
        return user


class SessionTokenObtainPairSerializer(TokenObtainSerializer):
    token_class = RefreshToken

    def validate(self, attrs):
        super().validate(attrs)
        if not self.user.is_email_verified:
            raise PermissionDenied('Verify your email before signing in.')
        return issue_login_tokens(self.user)


class SessionTokenRefreshSerializer(TokenRefreshSerializer):
    @transaction.atomic
    def validate(self, attrs):
        refresh = self.token_class(attrs['refresh'])
        user_id = refresh[api_settings.USER_ID_CLAIM]
        session_key = refresh.get(SESSION_CLAIM)
        lease = ActiveLoginSession.objects.select_for_update().filter(
            user_id=user_id, session_key=session_key, expires_at__gt=timezone.now(),
        ).first()
        if lease is None:
            raise AuthenticationFailed('Your session ended. Sign in again.', code='session_ended')

        data = super().validate(attrs)
        lease.expires_at = timezone.now() + SESSION_IDLE_LIMIT
        lease.save(update_fields=['expires_at'])
        return data
