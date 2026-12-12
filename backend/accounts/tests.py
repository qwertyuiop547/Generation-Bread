from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch

from django.core.cache import cache
from django.db import close_old_connections, connection
from django.test import TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from .login_sessions import AccountAlreadySignedIn, issue_login_tokens
from .models import ActiveLoginSession, CustomUser, MenuItem, Order, OrderItem
from .views import FEATURED_MENU_CACHE_KEY


class FeaturedMenuItemTests(APITestCase):
    url = '/api/auth/menu/featured/'

    def setUp(self):
        cache.delete(FEATURED_MENU_CACHE_KEY)
        self.addCleanup(cache.delete, FEATURED_MENU_CACHE_KEY)

    def test_featured_item_uses_completed_sales_across_customers(self):
        regular = CustomUser.objects.create(username='regular')
        other_customer = CustomUser.objects.create(username='other')
        new_customer = CustomUser.objects.create(username='new')
        MenuItem.objects.create(name='House Matcha (Blend)', price=150)
        MenuItem.objects.create(name='Ube Pandesal', price=65)
        MenuItem.objects.create(name='Ube Pandesal (Seasonal)', price=80, is_hidden=True)

        first_order = Order.objects.create(user=regular, status='completed', total_price=560)
        second_order = Order.objects.create(user=other_customer, status='completed', total_price=450, is_archived=True)
        cancelled_order = Order.objects.create(user=regular, status='cancelled', total_price=6500)
        OrderItem.objects.bulk_create([
            OrderItem(order=first_order, name='Ube Pandesal', quantity=4, price=65),
            OrderItem(order=first_order, name='House Matcha (Blend) (Large, 75% Sugar)', quantity=2, price=150),
            OrderItem(order=second_order, name='house matcha (blend)', quantity=3, price=150),
            OrderItem(order=second_order, name='Ube Pandesal (Seasonal)', quantity=20, price=80),
            OrderItem(order=cancelled_order, name='Ube Pandesal', quantity=100, price=65),
        ])

        for customer in (regular, new_customer):
            with self.subTest(customer=customer.username):
                self.client.force_authenticate(user=customer)
                response = self.client.get(self.url)
                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.assertEqual(response.data, {'item': {'name': 'House Matcha (Blend)', 'image_url': None}})

    def test_no_completed_sales_returns_no_best_seller(self):
        MenuItem.objects.create(name='Ube Pandesal', price=65)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data, {'item': None})


class CartApiTests(APITestCase):
    def setUp(self):
        self.user_email = 'cart-user@test.com'
        self.user = CustomUser.objects.create_user(
            username=self.user_email,
            email=self.user_email,
            password='test-password-123',
            first_name='Cart',
        )
        self.cart_url = '/api/auth/cart/'
        self.orders_url = '/api/auth/orders/'
        self.client.force_authenticate(user=self.user)

    def test_cart_can_be_saved_and_fetched(self):
        payload = {
            'email': self.user_email,
            'items': [
                {'name': 'Chocolate Milk', 'quantity': 2, 'price': '149.00'},
                {'name': 'Cookies & Cream', 'quantity': 1, 'price': '159.00'},
            ],
        }

        save_response = self.client.put(self.cart_url, payload, format='json')
        self.assertEqual(save_response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(save_response.data['items']), 2)
        self.assertEqual(save_response.data['total_items'], 3)

        get_response = self.client.get(self.cart_url)
        self.assertEqual(get_response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(get_response.data['items']), 2)
        self.assertEqual(get_response.data['total_items'], 3)
        self.assertEqual(str(get_response.data['total_price']), '457.00')

    def test_cart_can_be_cleared(self):
        self.client.put(
            self.cart_url,
            {
                'email': self.user_email,
                'items': [{'name': 'Vanilla Milkshake', 'quantity': 1, 'price': '149.00'}],
            },
            format='json',
        )

        clear_response = self.client.delete(self.cart_url, format='json')
        self.assertEqual(clear_response.status_code, status.HTTP_200_OK)

        get_response = self.client.get(self.cart_url)
        self.assertEqual(get_response.status_code, status.HTTP_200_OK)
        self.assertEqual(get_response.data['items'], [])
        self.assertEqual(get_response.data['total_items'], 0)

    def test_order_create_returns_order_token(self):
        order_response = self.client.post(
            self.orders_url,
            {
            'email': self.user_email,
            'total_price': '298.00',
            'payment_method': 'cash',
                'items': [
                    {'name': 'Chocolate Milk', 'quantity': 1, 'price': '149.00'},
                    {'name': 'Strawberry Milk', 'quantity': 1, 'price': '149.00'},
                ],
            },
            format='json',
        )
        self.assertEqual(order_response.status_code, status.HTTP_201_CREATED)
        self.assertIn('order_token', order_response.data)
        self.assertTrue(order_response.data['order_token'])

    def test_order_saves_dine_in_metadata(self):
        order_response = self.client.post(
            self.orders_url,
            {
            'email': self.user_email,
            'total_price': '149.00',
            'payment_method': 'cash',
            'order_type': 'Dine-In',
                'table_number': '5',
                'customer_name': 'Walk In Guest',
                'items': [
                    {'name': 'Chocolate Milk', 'quantity': 1, 'price': '149.00'},
                ],
            },
            format='json',
        )

        self.assertEqual(order_response.status_code, status.HTTP_201_CREATED)
        order = Order.objects.get(id=order_response.data['order_id'])
        self.assertEqual(order.order_type, 'dine_in')
        self.assertEqual(order.table_number, '5')
        self.assertEqual(order.customer_name, 'Walk In Guest')

    def test_cannot_cancel_another_users_order_via_email_spoof(self):
        order_response = self.client.post(
            self.orders_url,
            {
            'email': self.user_email,
            'total_price': '149.00',
            'payment_method': 'gcash',
            'items': [{'name': 'Chocolate Milk', 'quantity': 1, 'price': '149.00'}],
            },
            format='json',
        )
        order_id = order_response.data['order_id']
        attacker = CustomUser.objects.create_user(
            username='attacker@test.com',
            email='attacker@test.com',
            password='test-password-123',
        )
        self.client.force_authenticate(user=attacker)
        cancel = self.client.post(
            f'/api/auth/orders/{order_id}/cancel/',
            {'email': self.user_email, 'cancel_reason': 'Changed mind'},
            format='json',
        )
        self.assertEqual(cancel.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(Order.objects.get(id=order_id).status, 'pending')

    def test_customer_cannot_self_mark_payment_paid(self):
        order_response = self.client.post(
            self.orders_url,
            {
            'email': self.user_email,
            'total_price': '149.00',
            'payment_method': 'gcash',
            'items': [{'name': 'Chocolate Milk', 'quantity': 1, 'price': '149.00'}],
            },
            format='json',
        )
        order_id = order_response.data['order_id']
        pay = self.client.patch(
            f'/api/auth/orders/{order_id}/payment/',
            {'payment_method': 'gcash', 'payment_status': 'paid'},
            format='json',
        )
        self.assertEqual(pay.status_code, status.HTTP_200_OK)
        self.assertEqual(pay.data['payment_status'], 'unpaid')
        self.assertEqual(pay.data['payment_method'], 'gcash')


class SmartEtaApiTests(APITestCase):
    def setUp(self):
        self.user_email = 'eta-user@test.com'
        CustomUser.objects.create_user(
            username=self.user_email,
            email=self.user_email,
            password='test-password-123',
            first_name='Eta',
        )
        self.orders_url = '/api/auth/orders/'

    def _create_order(self, email=None):
        payload = {
            'email': email or self.user_email,
            'total_price': '149.00',
            'payment_method': 'cash',
            'items': [
                {'name': 'Chocolate Milk', 'quantity': 1, 'price': '149.00'},
            ],
        }
        return self.client.post(self.orders_url, payload, format='json')

    def test_order_create_returns_smart_eta(self):
        response = self._create_order()
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertIn('eta', response.data)
        self.assertIn('eta_label', response.data['eta'])
        self.assertGreater(response.data['eta']['eta_seconds'], 0)

    def test_order_detail_includes_smart_eta(self):
        create_response = self._create_order()
        order_id = create_response.data['order_id']
        detail_response = self.client.get(f'/api/auth/orders/{order_id}/')
        self.assertEqual(detail_response.status_code, status.HTTP_200_OK)
        self.assertIn('eta', detail_response.data)
        self.assertEqual(detail_response.data['eta']['status'], 'pending')

    def test_order_eta_endpoint(self):
        create_response = self._create_order()
        order_id = create_response.data['order_id']
        eta_response = self.client.get(f'/api/auth/orders/{order_id}/eta/')
        self.assertEqual(eta_response.status_code, status.HTTP_200_OK)
        self.assertEqual(eta_response.data['status'], 'pending')
        self.assertIn('message', eta_response.data)

    def test_eta_preview_endpoint(self):
        preview_response = self.client.get('/api/auth/eta/preview/?item_count=2')
        self.assertEqual(preview_response.status_code, status.HTTP_200_OK)
        self.assertEqual(preview_response.data['status'], 'preview')
        self.assertGreaterEqual(preview_response.data['item_units'], 1)

    def test_queue_ahead_increases_eta(self):
        first = self._create_order()
        second = self._create_order()
        first_eta = first.data['eta']['eta_seconds']
        second_eta = second.data['eta']['eta_seconds']
        self.assertGreaterEqual(second_eta, first_eta)
        self.assertEqual(second.data['eta']['queue_ahead'], 1)
        self.assertEqual(first.data['eta']['queue_position'], 1)
        self.assertEqual(second.data['eta']['queue_position'], 2)
        self.assertIn('in line', second.data['eta']['message'].lower())

    def test_eta_includes_queue_position_fields(self):
        response = self._create_order()
        eta = response.data['eta']
        self.assertIn('queue_position', eta)
        self.assertIn('queue_ahead', eta)
        self.assertEqual(eta['queue_position'], eta['queue_ahead'] + 1)


class SqlInjectionDefenseTests(APITestCase):
    """Parameterized queries + input validation must reject classic SQLi probes."""

    def setUp(self):
        self.user_email = 'safe-user@test.com'
        CustomUser.objects.create_user(
            username=self.user_email,
            email=self.user_email,
            password='test-password-123',
            first_name='Safe',
        )

    def test_order_list_rejects_sql_injection_email(self):
        payloads = [
            "'; OR 1=1 --@test.com",
            "admin'--@x.com",
            "1; DROP TABLE accounts_order;--@x.com",
            "a@b.com' UNION SELECT * FROM accounts_customuser--",
        ]
        for payload in payloads:
            with self.subTest(payload=payload):
                res = self.client.get('/api/auth/orders/', {'email': payload})
                # Unauthenticated list is blocked (401); email spoofing never reaches the ORM.
                self.assertIn(res.status_code, (status.HTTP_401_UNAUTHORIZED, status.HTTP_400_BAD_REQUEST))
                self.assertEqual(CustomUser.objects.count(), 1)

    def test_login_rejects_sql_injection_email(self):
        res = self.client.post(
            '/api/auth/jwt/login/',
            {'email': "' OR '1'='1", 'password': 'x'},
            format='json',
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_null_byte_query_rejected(self):
        res = self.client.get('/api/auth/orders/?email=safe-user%00@test.com')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_orm_lookup_treats_injection_as_literal_email(self):
        """Even if validation were bypassed, ORM would still bind as a parameter."""
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        evil = "nobody' OR '1'='1"
        with CaptureQueriesContext(connection) as ctx:
            list(CustomUser.objects.filter(email=evil))
        self.assertTrue(ctx.captured_queries)
        sql = ctx.captured_queries[-1]['sql']
        # Parameterized — payload is not concatenated as executable SQL keywords.
        self.assertIn('WHERE', sql.upper())
        self.assertNotIn("OR '1'='1", sql)

    def test_execute_parameterized_requires_bound_params(self):
        from django.db import connection
        from .sql_safety import execute_parameterized, UnsafeSQLError

        with connection.cursor() as cursor:
            execute_parameterized(
                cursor,
                'SELECT COUNT(*) FROM accounts_customuser WHERE email = %s',
                [self.user_email],
            )
            self.assertEqual(cursor.fetchone()[0], 1)

            with self.assertRaises(UnsafeSQLError):
                execute_parameterized(cursor, '', [])


class GoogleAuthBridgeTests(APITestCase):
    def setUp(self):
        self.url = '/api/auth/google/'
        self.bridge_secret = 'test-bridge-secret'

    def test_bridge_mints_jwt_for_google_email(self):
        from django.test import override_settings

        with override_settings(AUTH_BRIDGE_SECRET=self.bridge_secret):
            response = self.client.post(
                self.url,
                {'email': 'google-user@test.com', 'name': 'Google User'},
                format='json',
                HTTP_X_AUTH_BRIDGE_SECRET=self.bridge_secret,
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn('access', response.data)
        self.assertIn('refresh', response.data)
        self.assertEqual(response.data['user']['email'], 'google-user@test.com')
        self.assertTrue(
            CustomUser.objects.filter(email='google-user@test.com', is_email_verified=True).exists()
        )

    def test_bridge_rejects_missing_secret(self):
        from django.test import override_settings

        with override_settings(AUTH_BRIDGE_SECRET=self.bridge_secret):
            response = self.client.post(
                self.url,
                {'email': 'google-user@test.com', 'name': 'Google User'},
                format='json',
            )

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)


class SingleLoginSessionTests(APITestCase):
    login_url = '/api/auth/jwt/login/'

    def setUp(self):
        self.email = 'session-warning@test.com'
        self.password = 'session-warning-password'
        self.user = CustomUser.objects.create_user(
            username=self.email,
            email=self.email,
            password=self.password,
            is_email_verified=True,
        )

    def sign_in(self, password=None):
        return self.client.post(self.login_url, {
            'email': self.email,
            'password': self.password if password is None else password,
        }, format='json')

    def test_second_login_is_blocked_after_credentials_are_verified(self):
        first_login = self.sign_in()
        self.assertEqual(first_login.status_code, status.HTTP_200_OK)

        failed_login = self.sign_in(password='wrong-password')
        self.assertEqual(failed_login.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertNotEqual(failed_login.data.get('code'), 'ACCOUNT_ALREADY_SIGNED_IN')

        second_browser = self.sign_in()
        self.assertEqual(second_browser.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(second_browser.data['code'], 'ACCOUNT_ALREADY_SIGNED_IN')
        self.assertNotIn('access', second_browser.data)
        self.assertNotIn('refresh', second_browser.data)

    def test_logout_revokes_existing_tokens_and_allows_a_new_login(self):
        first_browser = self.sign_in()
        refreshed = self.client.post('/api/auth/token/refresh/', {
            'refresh': first_browser.data['refresh'],
        }, format='json')
        self.assertEqual(refreshed.status_code, status.HTTP_200_OK)
        self.assertEqual(self.sign_in().status_code, status.HTTP_409_CONFLICT)

        # Another tab can sign out with the refresh token from before rotation.
        logged_out = self.client.post('/api/auth/logout/', {
            'refresh': first_browser.data['refresh'],
        }, format='json')
        self.assertEqual(logged_out.status_code, status.HTTP_200_OK)
        self.assertEqual(self.sign_in().status_code, status.HTTP_200_OK)
        old_access = self.client.get('/api/auth/me/', HTTP_AUTHORIZATION=f"Bearer {refreshed.data['access']}")
        self.assertEqual(old_access.status_code, status.HTTP_401_UNAUTHORIZED)
        old_refresh = self.client.post('/api/auth/token/refresh/', {'refresh': refreshed.data['refresh']}, format='json')
        self.assertEqual(old_refresh.status_code, status.HTTP_401_UNAUTHORIZED)
        self.client.post('/api/auth/logout/', {'refresh': refreshed.data['refresh']}, format='json')
        self.assertEqual(self.sign_in().status_code, status.HTTP_409_CONFLICT)

    def test_google_sign_in_cannot_open_a_second_session(self):
        self.sign_in()

        with self.settings(AUTH_BRIDGE_SECRET='test-session-bridge-secret'):
            response = self.client.post('/api/auth/google/', {
                'email': self.email,
                'name': 'Test User',
            }, format='json', HTTP_X_AUTH_BRIDGE_SECRET='test-session-bridge-secret')

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertNotIn('access', response.data)

    def test_legacy_login_endpoints_use_the_same_session_limit(self):
        self.sign_in()
        for url, identity in (('/api/auth/token/', 'username'), ('/api/auth/login/', 'email')):
            response = self.client.post(url, {identity: self.email, 'password': self.password}, format='json')
            self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)

    def test_inactive_session_expires_and_legacy_tokens_cannot_bypass_the_limit(self):
        legacy_token = RefreshToken.for_user(self.user)
        old_access = self.client.get('/api/auth/me/', HTTP_AUTHORIZATION=f'Bearer {legacy_token.access_token}')
        self.assertEqual(old_access.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.sign_in().status_code, status.HTTP_200_OK)
        ActiveLoginSession.objects.filter(user=self.user).update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.sign_in().status_code, status.HTTP_200_OK)

    def test_reset_password_releases_the_session(self):
        first_login = self.sign_in()
        code = self.user.generate_verification_code()
        reset = self.client.post('/api/auth/reset-password/', {
            'email': self.email,
            'code': code,
            'new_password': 'new-session-warning-password',
        }, format='json')
        self.assertEqual(reset.status_code, status.HTTP_200_OK)
        old_access = self.client.get('/api/auth/me/', HTTP_AUTHORIZATION=f"Bearer {first_login.data['access']}")
        self.assertEqual(old_access.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.sign_in(password='new-session-warning-password').status_code, status.HTTP_200_OK)

    def test_production_mail_failure_does_not_disclose_the_reset_code(self):
        with self.settings(DEBUG=False), patch('accounts.views._send_auth_email', side_effect=OSError):
            response = self.client.post('/api/auth/forgot-password/', {'email': self.email}, format='json')
        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertNotIn('demo_code', response.data)


class ConcurrentLoginTests(TransactionTestCase):
    @skipUnlessDBFeature('has_select_for_update')
    def test_two_simultaneous_sign_ins_only_issue_one_token_pair(self):
        user = CustomUser.objects.create_user(username='simultaneous@test.com')
        start = Barrier(2, timeout=10)

        def attempt():
            close_old_connections()
            try:
                start.wait()
                issue_login_tokens(user)
                return status.HTTP_200_OK
            except AccountAlreadySignedIn:
                return status.HTTP_409_CONFLICT
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as workers:
            self.assertCountEqual(workers.map(lambda _: attempt(), range(2)), [200, 409])

