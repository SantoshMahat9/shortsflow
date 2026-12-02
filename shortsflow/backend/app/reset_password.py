"""
Forgot the ShortsFlow password? Run on the PC that runs ShortsFlow, from shortsflow/backend:

    .venv\\Scripts\\python.exe -m app.reset_password

It removes the saved password (videos and settings are kept) and signs every device out. Restart
ShortsFlow, open http://localhost:8010 on this PC and create a new password.
"""
from app.config import get_settings
from app.database import SessionLocal, init_db
from app.models import AppAuth


def main() -> None:
    init_db()
    with SessionLocal() as db:
        row = db.get(AppAuth, 1)
        if row is None or not row.password_hash:
            print("No saved password to reset.")
        else:
            row.password_hash = None
            db.commit()
            print("Password removed. Restart ShortsFlow, then create a new one at http://localhost:8010 on this PC.")
    if get_settings().APP_PASSWORD:
        print("Note: APP_PASSWORD is set in .env, so that password is still used until you change or remove it.")


if __name__ == "__main__":
    main()
