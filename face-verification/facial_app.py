"""Vercel entrypoint that mounts the temporary facial evaluation router."""
from main import app
from facial_test_routes import router as facial_test_router

app.include_router(facial_test_router)
