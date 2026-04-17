from fastapi import APIRouter, HTTPException, Depends, status, Body, UploadFile, File # Ensure UploadFile, File are imported
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from jose import jwt, JWTError
from passlib.hash import bcrypt
from sqlalchemy.orm import Session
from models import User, UserCreate, Token, RefreshToken, PasswordChangeRequest, UserProfileView, UserProfileUpdate 
from database import SessionLocal
import models
from typing import Optional
import datetime
from datetime import timedelta
from dotenv import load_dotenv
import os 
import uuid 


load_dotenv()

# --- Configuration Constants ---
SECRET_KEY = os.getenv("SECRET_KEY", "your-fallback-super-secret-key") 
# print(f"DEBUG: SECRET_KEY loaded from environment: {'***REDACTED***' if SECRET_KEY != 'your-fallback-super-secret-key' else 'USING FALLBACK'}")
# print(f"DEBUG: First 5 chars of SECRET_KEY: {SECRET_KEY[:5]}...") # You can print a few chars to confirm it's not the fallback
ALGORITHM = "HS256"

ACCESS_TOKEN_EXPIRE_MINUTES = 15
REFRESH_TOKEN_EXPIRE_DAYS = 7   

PROFILE_PICS_UPLOAD_DIR = "profile_pics"
os.makedirs(PROFILE_PICS_UPLOAD_DIR, exist_ok=True) 

router = APIRouter(tags=["Authentication"])
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="token")

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

# --- Helper functions (unchanged) ---
def create_access_token(data: dict, expires_delta: Optional[timedelta] = None):
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.datetime.now(datetime.timezone.utc) + expires_delta
    else:
        expire = datetime.datetime.now(datetime.timezone.utc) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire.timestamp()})
    encoded_jwt = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt, expire

def create_refresh_token(user_id: int, expires_delta: Optional[timedelta] = None):
    if expires_delta:
        expire = datetime.datetime.now(datetime.timezone.utc) + expires_delta
    else:
        expire = datetime.datetime.now(datetime.timezone.utc) + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)

    refresh_token_payload = {
        "sub": str(user_id),
        "exp": expire.timestamp(),
        "iat": datetime.datetime.now(datetime.timezone.utc).timestamp()
    }
    encoded_refresh_token = jwt.encode(refresh_token_payload, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_refresh_token, expire

def get_user_from_refresh_token(db: Session, refresh_token: str) -> Optional[User]:
    try:
        payload = jwt.decode(refresh_token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id_str: Optional[str] = payload.get("sub")
        if user_id_str is None:
            return None
        user_id = int(user_id_str)
    except (JWTError, ValueError):
        return None

    db_refresh_token = db.query(RefreshToken).filter(
        RefreshToken.token == refresh_token,
        RefreshToken.expires_at > datetime.datetime.now(datetime.timezone.utc),
        RefreshToken.revoked_at == None
    ).first()

    if db_refresh_token is None:
        return None

    user = db.query(User).filter(User.id == user_id).first()
    return user

def get_current_user(token: str = Depends(oauth2_scheme)) -> dict:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: Optional[str] = payload.get("sub")
        if username is None:
            raise credentials_exception
        return payload
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")


# --- Authentication API Endpoints with Documentation ---

@router.post(
    "/register", 
    response_model=Token, 
    summary="Register a new user and log in",
    responses={
        200: {"description": "User successfully registered and logged in"},
        400: {"description": "Username or Email already exists",
              "content": {"application/json": {"example": {"detail": "Username already exists"}}}}
    }
)
def register(user_data: UserCreate, db: Session = Depends(get_db)):
    """
    Registers a new user account with a username, password, email, and full name.
    If successful, it automatically logs the user in and returns access and refresh tokens.
    
    - **username**: Unique identifier for the user.
    - **password**: User's chosen password.
    - **email**: (Optional) User's email address (must be unique if provided).
    - **full_name**: (Optional) User's full name.
    """
    if db.query(User).filter_by(username=user_data.username).first():
        raise HTTPException(status_code=400, detail="Username already exists")
    if user_data.email and db.query(User).filter_by(email=user_data.email).first():
        raise HTTPException(status_code=400, detail="Email already registered.")
    
    hashed_password = bcrypt.hash(user_data.password)
    db_user = User(
        username=user_data.username, 
        hashed_password=hashed_password,
        email=user_data.email,      
        full_name=user_data.full_name 
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    
    access_token, access_token_expires_at = create_access_token(data={"sub": db_user.username})
    refresh_token_string, refresh_token_expires_at = create_refresh_token(user_id=db_user.id)

    db_refresh_token_record = RefreshToken(
        token=refresh_token_string,
        user_id=db_user.id,
        expires_at=refresh_token_expires_at
    )
    db.add(db_refresh_token_record)
    db.commit()

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "refresh_token": refresh_token_string,
        "expires_in": int((access_token_expires_at - datetime.datetime.now(datetime.timezone.utc)).total_seconds())
    }


@router.post(
    "/token", 
    response_model=Token, 
    summary="Login user and get access/refresh tokens",
    responses={
        200: {"description": "User successfully logged in"},
        401: {"description": "Invalid credentials",
              "content": {"application/json": {"example": {"detail": "Invalid credentials"}}}}
    }
)
def login(form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    """
    Authenticates a user with a username and password (sent as form data).
    Returns new access and refresh tokens. Any existing unrevoked refresh token
    for this user will be invalidated.
    """
    user = db.query(User).filter_by(username=form_data.username).first()
    
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if not bcrypt.verify(form_data.password, user.hashed_password): # type: ignore
        raise HTTPException(status_code=401, detail="Invalid credentials")

    access_token, access_token_expires_at = create_access_token(data={"sub": user.username})
    refresh_token_string, refresh_token_expires_at = create_refresh_token(user_id=user.id)

    existing_unrevoked_refresh_token = db.query(RefreshToken).filter_by(user_id=user.id, revoked_at=None).first()
    if existing_unrevoked_refresh_token:
        existing_unrevoked_refresh_token.revoked_at = datetime.datetime.now(datetime.timezone.utc)
        # Changes are staged, commit will happen with the new token.

    new_db_refresh_token = RefreshToken(
        token=refresh_token_string,
        user_id=user.id,
        expires_at=refresh_token_expires_at
    )
    db.add(new_db_refresh_token)
    db.commit()

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "refresh_token": refresh_token_string,
        "expires_in": int((access_token_expires_at - datetime.datetime.now(datetime.timezone.utc)).total_seconds())
    }


@router.post(
    "/refresh", 
    response_model=Token, 
    summary="Refresh access and refresh tokens",
    responses={
        200: {"description": "Tokens successfully refreshed"},
        401: {"description": "Invalid or expired refresh token",
              "content": {"application/json": {"example": {"detail": "Invalid or expired refresh token"}}}}
    }
)
def refresh_token(refresh_token: str = Body(..., embed=True, description="The current refresh token to be exchanged."), db: Session = Depends(get_db)):
    """
    Refreshes access token and potentially refresh token.
    Takes a refresh token, validates it, revokes it (single-use pattern),
    and issues new access and refresh tokens.
    """
    user = get_user_from_refresh_token(db, refresh_token)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired refresh token")

    db_refresh_token = db.query(RefreshToken).filter_by(token=refresh_token).first()
    if db_refresh_token:
        db_refresh_token.revoked_at = datetime.datetime.now(datetime.timezone.utc)
        db.commit()
    else:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token already used or revoked.")

    new_access_token, new_access_token_expires_at = create_access_token(data={"sub": user.username})
    new_refresh_token_string, new_refresh_token_expires_at = create_refresh_token(user_id=user.id)

    new_db_refresh_token_record = RefreshToken(
        token=new_refresh_token_string,
        user_id=user.id,
        expires_at=new_refresh_token_expires_at
    )
    db.add(new_db_refresh_token_record)
    db.commit()

    return {
        "access_token": new_access_token,
        "token_type": "bearer",
        "refresh_token": new_refresh_token_string,
        "expires_in": int((new_access_token_expires_at - datetime.datetime.now(datetime.timezone.utc)).total_seconds())
    }


@router.post(
    "/logout", 
    status_code=status.HTTP_200_OK, 
    summary="Log out user by revoking refresh token",
    responses={
        200: {"description": "Successfully logged out."},
        422: {"description": "Validation error (e.g., missing refresh_token)",
              "content": {"application/json": {"example": {"detail": "Body is missing fields like refresh_token"}}}}
    }
)
def logout(refresh_token: str = Body(..., embed=True, description="The refresh token to revoke."), db: Session = Depends(get_db)):
    """
    Logs out the user by revoking their refresh token.
    This invalidates all future access tokens that could be generated from this refresh token.
    For security, the response does not indicate if the token existed or was already revoked.
    """
    db_refresh_token_to_revoke = db.query(RefreshToken).filter(
        RefreshToken.token == refresh_token,
        RefreshToken.revoked_at == None
    ).first()

    if db_refresh_token_to_revoke:
        db_refresh_token_to_revoke.revoked_at = datetime.datetime.now(datetime.timezone.utc)
        db.commit()
        return {"msg": "Successfully logged out."}
    else:
        return {"msg": "Logout request received."}


@router.post(
    "/users/me/password", 
    status_code=status.HTTP_200_OK, 
    summary="Change authenticated user's password",
    responses={
        200: {"description": "Password successfully changed."},
        401: {"description": "Invalid current password",
              "content": {"application/json": {"example": {"detail": "Invalid current password."}}}},
        404: {"description": "User not found",
              "content": {"application/json": {"example": {"detail": "User not found."}}}}
    }
)
def change_password(
    password_change: PasswordChangeRequest,
    db: Session = Depends(get_db),
    current_user_payload: dict = Depends(get_current_user)
):
    """
    Allows a logged-in user to change their password.
    Requires current password for verification.
    Crucially, it revokes all active refresh tokens for the user,
    forcing re-login on all devices for enhanced security after a password change.
    """
    username = current_user_payload["sub"]
    user = db.query(User).filter_by(username=username).first()

    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if not bcrypt.verify(password_change.current_password, user.hashed_password): # type: ignore
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid current password.")

    user.hashed_password = bcrypt.hash(password_change.new_password)
    
    db.query(RefreshToken).filter_by(user_id=user.id, revoked_at=None).update(
        {"revoked_at": datetime.datetime.now(datetime.timezone.utc)}
    )
    db.commit()

    return {"msg": "Password changed successfully. Please log in again with your new password."}


# --- User Profile API Endpoints with Documentation ---

@router.get(
    "/users/me/profile", 
    response_model=UserProfileView, 
    summary="Get authenticated user's profile",
    responses={
        200: {"description": "User profile successfully retrieved."},
        401: {"description": "Not authenticated",
              "content": {"application/json": {"example": {"detail": "Could not validate credentials"}}}},
        404: {"description": "User not found",
              "content": {"application/json": {"example": {"detail": "User not found."}}}}
    }
)
def get_user_profile(
    db: Session = Depends(get_db),
    current_user_payload: dict = Depends(get_current_user)
):
    """
    Retrieves the profile data (username, email, full name, profile picture filename)
    for the authenticated user.
    """
    username = current_user_payload["sub"]
    user = db.query(User).filter_by(username=username).first()
    
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    
    return UserProfileView.model_validate(user)

@router.put(
    "/users/me/profile", 
    response_model=UserProfileView, 
    summary="Update authenticated user's profile",
    responses={
        200: {"description": "User profile successfully updated."},
        400: {"description": "Email already registered",
              "content": {"application/json": {"example": {"detail": "Email already registered by another user."}}}},
        401: {"description": "Not authenticated"},
        404: {"description": "User not found"}
    }
)
def update_user_profile(
    profile_data: UserProfileUpdate,
    db: Session = Depends(get_db),
    current_user_payload: dict = Depends(get_current_user)
):
    """
    Updates the profile data (email and/or full name) for the authenticated user.
    Only fields provided in the request body are updated.
    """
    username = current_user_payload["sub"]
    user = db.query(User).filter_by(username=username).first()

    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    
    if profile_data.email is not None:
        if profile_data.email != user.email and db.query(User).filter_by(email=profile_data.email).first():
            raise HTTPException(status_code=400, detail="Email already registered by another user.")
        user.email = profile_data.email
    
    if profile_data.full_name is not None:
        user.full_name = profile_data.full_name
        
    db.commit()
    db.refresh(user)
    
    return UserProfileView.model_validate(user)


@router.post(
    "/users/me/profile-pic", 
    response_model=UserProfileView, 
    summary="Upload or update user's profile picture",
    responses={
        200: {"description": "Profile picture successfully uploaded."},
        400: {"description": "Invalid file type or size",
              "content": {"application/json": {"example": {"detail": "Uploaded file is not an image."}}}},
        401: {"description": "Not authenticated"},
        404: {"description": "User not found"},
        500: {"description": "Server error during file saving",
              "content": {"application/json": {"example": {"detail": "Could not save profile picture: [error details]"}}}}
    }
)
async def upload_profile_picture(
    file: UploadFile = File(..., description="Profile picture file"),
    db: Session = Depends(get_db),
    current_user_payload: dict = Depends(get_current_user)
):
    """
    Uploads a profile picture for the authenticated user.
    Automatically handles deleting any previously uploaded profile picture.
    Only image files are accepted.
    """
    username = current_user_payload["sub"]
    user = db.query(User).filter_by(username=username).first()

    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    
    if file.content_type is None or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Uploaded file is not an image.")
    
    # Generate unique filename for the profile picture
    unique_filename = f"pp_{uuid.uuid4()}_{file.filename}"
    file_path = os.path.join(PROFILE_PICS_UPLOAD_DIR, unique_filename)

    try:
        with open(file_path, "wb") as buffer:
            buffer.write(await file.read())
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not save profile picture: {e}")

    # Delete old profile picture file if it exists
    if user.profile_pic_filename:
        old_file_path = os.path.join(PROFILE_PICS_UPLOAD_DIR, user.profile_pic_filename)
        if os.path.exists(old_file_path):
            os.remove(old_file_path)

    user.profile_pic_filename = unique_filename
    db.commit()
    db.refresh(user)
    
    return UserProfileView.model_validate(user)