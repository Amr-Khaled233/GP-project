# models.py
from sqlalchemy import Column, Integer, String, ForeignKey, Float, DateTime, Boolean # Ensure all necessary imports
from sqlalchemy.orm import declarative_base, relationship, Session # Ensure all necessary imports
from pydantic import BaseModel, Field, EmailStr # <--- IMPORT EmailStr for email validation
from typing import Any, List, Optional
import datetime

Base = declarative_base()

class User(Base):
    __tablename__ = "users"
    id: Any = Column(Integer, primary_key=True, index=True)
    username: Any = Column(String, unique=True, nullable=False)
    hashed_password: Any = Column(String, nullable=False)
    # --- NEW PROFILE FIELDS ---
    email: Any = Column(String, unique=True, nullable=True) # Optional email
    full_name: Any = Column(String, nullable=True) # Optional full name
    profile_pic_filename: Any = Column(String, nullable=True) # Stores filename of profile pic
    # --- END NEW PROFILE FIELDS ---

class RefreshToken(Base):
    __tablename__ = "refresh_tokens"
    id: Any = Column(Integer, primary_key=True, index=True)
    token: Any = Column(String, unique=True, nullable=False)
    user_id: Any = Column(Integer, ForeignKey("users.id"), nullable=False)
    user = relationship("User")
    expires_at: Any = Column(DateTime, nullable=False)
    revoked_at: Any = Column(DateTime, nullable=True)

class Image(Base):
    __tablename__ = "images"
    id: Any = Column(Integer, primary_key=True, index=True)
    filename: Any = Column(String, unique=True, nullable=False)
    username: Any = Column(String, nullable=False)
    annotations = relationship("Annotation", back_populates="image", cascade="all, delete-orphan")

class Annotation(Base):
    __tablename__ = "annotations"
    id: Any = Column(Integer, primary_key=True)
    username: Any = Column(String, nullable=False)
    label: Any = Column(String, nullable=False)
    x1: Any = Column(Integer, nullable=False)
    y1: Any = Column(Integer, nullable=False)
    x2: Any = Column(Integer, nullable=False)
    y2: Any = Column(Integer, nullable=False)
    confidence: Any = Column(Float, nullable=True)
    source_type: Any = Column(String, default="detected")

    image_id: Any = Column(Integer, ForeignKey("images.id"), nullable=False)
    image = relationship("Image", back_populates="annotations")

def get_annotations_by_user(db: Session, username: str):
    return db.query(Annotation).filter_by(username=username).all()

# --- MODIFIED: UserCreate to include new fields ---
class UserCreate(BaseModel):
    username: str
    password: str
    email: Optional[EmailStr] = None # Make email optional and use EmailStr for validation
    full_name: Optional[str] = None # Make full_name optional

# --- NEW: UserProfileView and UserProfileUpdate Models ---
class UserProfileView(BaseModel):
    username: str
    email: Optional[EmailStr] = None
    full_name: Optional[str] = None
    profile_pic_filename: Optional[str] = None # For displaying the pic
    
    class Config:
        from_attributes = True # Allow SQLAlchemy ORM models to be converted directly

class UserProfileUpdate(BaseModel):
    email: Optional[EmailStr] = None
    full_name: Optional[str] = None
    # Profile pic update will be a separate endpoint for file uploads
    # Password change is also a separate endpoint

# --- Existing Pydantic Models ---
class Token(BaseModel):
    access_token: str
    token_type: str
    refresh_token: str
    expires_in: int

class PasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str

class AnnotationInput(BaseModel):
    id: Optional[int] = None
    label: str
    box: List[int]
    confidence: Optional[float] = None

class AnnotateRequest(BaseModel):
    image_id: int
    annotations: List[AnnotationInput]

    class Config:
        json_schema_extra = {
            "example": {
                "image_id": 1,
                "annotations": [
                    {"id": 101, "label": "dog", "box": [131, 219, 309, 541], "confidence": 0.90},
                    {"label": "manual_object", "box": [50,50,100,100]},
                ]
            }
        }

class AnnotationHistoryItem(BaseModel):
    id: int
    label: str
    box: List[int]
    confidence: Optional[float]
    source_type: str
    
    class Config:
        from_attributes = True 

class ImageHistoryItem(BaseModel):
    id: int
    filename: str
    annotations: List[AnnotationHistoryItem]
    
    class Config:
        from_attributes = True

class PaginatedImageHistory(BaseModel):
    total_count: int
    items: List[ImageHistoryItem]