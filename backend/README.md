# StayCare Backend (Django + PostgreSQL)

## Setup (beginner steps)
1. Install PostgreSQL and create a database named `staycare`.
2. `cd backend`, then `python -m venv venv` and activate it.
3. `pip install -r requirements.txt`
4. Copy `.env.example` to `.env` and set your password.
5. Enable the extension used by the double-booking rule:
   `psql -d staycare -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"`
6. `python manage.py migrate` (migrations 0001, 0002 and 0003 are already in the project).
7. `python manage.py createsuperuser` (or create a super admin with role `super_admin`).
8. `python manage.py runserver` and open the front-end. Add `?demo` to the URL to use the built-in demo data without the backend.

## How the rules work
- **Subscription**: a new tenant is created unpaid (`expires_on` is empty) and cannot log in until a payment is confirmed. Bank transfers are activated by a super admin. Expired or suspended tenants see the Subscription Required page.
- **No double booking**: three layers. An explicit overlap query inside a transaction with a row lock, a friendly 409 message, and a PostgreSQL exclusion constraint as the final guard.
- **Check-out**: blocked while a balance is due. Sets the room to available and Dirty.
- **Guests**: a guest's bookings are resolved from their login email on the server. The client cannot choose another guest.

## Security notes
- Passwords are hashed by Django (PBKDF2), never stored in plain text.
- CSRF protection is on for every POST/PUT/DELETE.
- Every query filters by `tenant` taken from the logged-in user, never from the request body.