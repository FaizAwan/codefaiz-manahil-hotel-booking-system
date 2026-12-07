# StayCare Backend (Django + PostgreSQL)

## Setup (beginner steps)
1. Install PostgreSQL and create a database named `staycare`.
2. `cd backend`, then `python -m venv venv` and activate it.
3. `pip install -r requirements.txt`
4. Copy `.env.example` to `.env` and set your password.
5. Add the PostgreSQL extension used by the double-booking rule:
   `psql -d staycare -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"`
6. `python manage.py makemigrations hotel` then `python manage.py migrate`
7. `python manage.py createsuperuser` (or create a super admin with role `super_admin`).
8. `python manage.py runserver` and open http://127.0.0.1:8000 for the front-end (serve the project root with any static server, or open index.html and point API_BASE to http://127.0.0.1:8000/api).

## Security notes
- Passwords are hashed by Django (PBKDF2), never stored in plain text.
- CSRF protection is on for every POST/PUT/DELETE.
- Every query filters by `tenant` taken from the logged-in user, never from the request body.
- The PostgreSQL exclusion constraint on `Booking` stops double booking at the database level.