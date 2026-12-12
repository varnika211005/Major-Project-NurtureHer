from fastapi import APIRouter, BackgroundTasks, Depends, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.core.config import settings
from app.core.rate_limit import FORGOT_PASSWORD_LIMIT, LOGIN_LIMIT, RESET_PASSWORD_LIMIT, limiter
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    LogoutRequest,
    RefreshRequest,
    ResetPasswordRequest,
    TokenPair,
    UserCreate,
    UserRead,
)
from app.schemas.common import MessageResponse
from app.core.security import UserRole
from app.services.auth import AuthService
from app.services.email_service import send_password_reset_email

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/register", response_model=UserRead, status_code=status.HTTP_201_CREATED)
async def register(payload: UserCreate, db: AsyncSession = Depends(get_db)):
    return await AuthService(db).register(payload)


@router.post("/login", response_model=TokenPair)
@limiter.limit(LOGIN_LIMIT)
async def login(request: Request, payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    return await AuthService(db).login(
        email=payload.email,
        password=payload.password,
        portal=payload.portal,
        doctor_id=payload.doctor_id,
        medical_license=payload.medical_license,
        mother_id=payload.mother_id,
    )


@router.post("/admin/login", response_model=TokenPair)
@limiter.limit(LOGIN_LIMIT)
async def admin_login(request: Request, payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    return await AuthService(db).login(payload.email, payload.password, UserRole.ADMIN)


@router.post("/refresh", response_model=TokenPair)
async def refresh(payload: RefreshRequest, db: AsyncSession = Depends(get_db)):
    return await AuthService(db).refresh(payload.refresh_token)


@router.post("/logout", response_model=MessageResponse)
async def logout(payload: LogoutRequest, db: AsyncSession = Depends(get_db)):
    await AuthService(db).logout(payload.refresh_token)
    return MessageResponse(message="Logged out successfully.")


@router.post("/forgot-password", response_model=ForgotPasswordResponse)
@limiter.limit(FORGOT_PASSWORD_LIMIT)
async def forgot_password(
    request: Request, payload: ForgotPasswordRequest, background_tasks: BackgroundTasks, db: AsyncSession = Depends(get_db)
):
    token = await AuthService(db).forgot_password(payload.email)
    production = settings.environment.lower() == "production"
    if production and token:
        # Sent after the response, so timing does not reveal whether the account exists.
        background_tasks.add_task(send_password_reset_email, payload.email.lower(), token)
    return ForgotPasswordResponse(
        message="If the email exists, password reset instructions will be sent.",
        # Development only: the token is shown on screen instead of emailed.
        reset_token=None if production else token,
    )


@router.post("/reset-password", response_model=MessageResponse)
@limiter.limit(RESET_PASSWORD_LIMIT)
async def reset_password(request: Request, payload: ResetPasswordRequest, db: AsyncSession = Depends(get_db)):
    await AuthService(db).reset_password(payload.token, payload.new_password)
    return MessageResponse(message="Password reset successfully.")


@router.post("/change-password", response_model=MessageResponse)
async def change_password(
    payload: ChangePasswordRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await AuthService(db).change_password(user, payload.current_password, payload.new_password)
    return MessageResponse(message="Password changed successfully.")


@router.get("/me", response_model=UserRead)
async def me(user: User = Depends(get_current_user)):
    return user
