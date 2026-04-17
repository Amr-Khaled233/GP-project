from fastapi import FastAPI, UploadFile, File, Depends, HTTPException, Body, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
# Import specific functions from ml.py
from ml import run_detection, save_or_update_annotation, delete_annotation_from_db
from auth import router as auth_router, get_current_user
from database import SessionLocal, engine
import models
# Import specific models used directly in main.py
from models import (
    AnnotateRequest, Image, AnnotationInput, PasswordChangeRequest, 
    RefreshToken, UserProfileView, UserProfileUpdate, PaginatedImageHistory, AnnotationHistoryItem, ImageHistoryItem
)
from fastapi.responses import FileResponse # For serving files (images)
from typing import List # For type hinting lists
from sqlalchemy.orm import joinedload # To efficiently load related annotations

import os
import uuid # For generating unique filenames

# --- Configuration for file uploads ---
# Directory for general image uploads (for detection/annotation)
UPLOAD_DIR = "uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True) # Create the directory if it doesn't exist

# Directory for profile picture uploads
PROFILE_PICS_UPLOAD_DIR = "profile_pics"
os.makedirs(PROFILE_PICS_UPLOAD_DIR, exist_ok=True) # Create the directory if it doesn't exist

# --- End Configuration ---

# Create database tables based on models.py definitions.
# This ensures all defined SQLAlchemy models (User, Image, Annotation, RefreshToken)
# have their corresponding tables created in app.db when the app starts.
# !! IMPORTANT: If you change your models.py schema, DELETE app.db and restart the server
# for this line to recreate the database with the new schema.
models.Base.metadata.create_all(bind=engine) 

# Initialize FastAPI application
app = FastAPI(
    title="YOLOv8 Annotation API",
    description="Backend API for image annotation with YOLOv8 detection and user management.",
    version="1.0.0",
)

# Configure CORS middleware.
# In production, 'allow_origins' should be restricted to your frontend's actual domain(s).
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], # Allows requests from any origin (DEVELOPMENT ONLY)
    allow_credentials=True,
    allow_methods=["*"], # Allow all HTTP methods (GET, POST, PUT, DELETE, OPTIONS)
    allow_headers=["*"], # Allow all headers
)

# Include the authentication router (from auth.py) which contains auth and user-related endpoints.
app.include_router(auth_router)

# Database dependency function.
# This function yields a database session that FastAPI manages,
# ensuring it's closed after the request.
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

# --- API Endpoints ---

@app.post("/detect/", tags=["Detection"])
async def detect(
    file: UploadFile = File(..., description="Image file to perform object detection on."),
    db: Session = Depends(get_db),
    user=Depends(get_current_user) # This endpoint requires user authentication.
):
    """
    Uploads an image file to the server, performs object detection using YOLOv8,
    saves the image's metadata and initial detections to the database,
    and returns detection results (including database IDs and confidence) to the frontend.
    """
    # Calls the run_detection function from ml.py.
    # It passes the uploaded file, database session, and authenticated user's username.
    result = await run_detection(file, db, user["sub"])
    return result


@app.post("/annotations/manual/", tags=["Annotation Management"])
def create_manual_annotation(
    image_id: int = Query(..., description="ID of the image to associate the annotation with."), # Expected as a query parameter (e.g., /annotations/manual/?image_id=1)
    annotation_input: AnnotationInput = Body(..., description="Details of the new manual annotation."), # Pydantic model representing a single new annotation
    db: Session = Depends(get_db),
    user=Depends(get_current_user) # Requires user authentication
):
    """
    Creates a new manual annotation for a specific image.
    This is typically used for annotations drawn by the user that were not detected by the model.
    Automatically marked as 'manual' source type with high confidence.
    """
    # Verify that the image exists and belongs to the authenticated user.
    image_record = db.query(Image).filter_by(id=image_id, username=user["sub"]).first()
    if not image_record:
        raise HTTPException(status_code=404, detail="Image not found or not owned by user.")
    
    # Calls save_or_update_annotation from ml.py.
    # Since annotation_input.id is None (for a new creation), it will create a new record.
    created_annotation = save_or_update_annotation(db, user["sub"], image_id, annotation_input)
    return {"msg": "Annotation created successfully", "annotation_id": created_annotation.id}


@app.put("/annotations/{annotation_id}", tags=["Annotation Management"])
def update_annotation(
    annotation_id: int, # Annotation ID from the URL path (e.g., /annotations/101)
    image_id: int = Query(..., description="ID of the image the annotation belongs to."), # Expected as a query parameter (e.g., ?image_id=1)
    annotation_input: AnnotationInput = Body(..., description="Updated annotation details."), # Pydantic model representing the updated annotation data
    db: Session = Depends(get_db),
    user=Depends(get_current_user) # Requires user authentication
):
    """
    Updates an existing annotation by its ID.
    This endpoint enforces security rules: only allows updates if the original
    detection confidence was below threshold OR if it's a manual/edited annotation.
    """
    # Security check: Ensure the ID in the URL path matches the ID provided in the request body.
    if annotation_input.id != annotation_id: # type: ignore
        raise HTTPException(status_code=400, detail="Annotation ID in path does not match ID in body.")

    # Calls save_or_update_annotation from ml.py.
    # Since annotation_input.id is provided, it will attempt to update an existing record,
    # applying the defined security rules.
    updated_annotation = save_or_update_annotation(db, user["sub"], image_id, annotation_input)
    return {"msg": "Annotation updated successfully", "annotation_id": updated_annotation.id}


@app.delete("/annotations/{annotation_id}", tags=["Annotation Management"])
def delete_annotation(
    annotation_id: int, # Annotation ID from the URL path (e.g., /annotations/101)
    image_id: int = Query(..., description="ID of the image the annotation belongs to."), # Expected as a query parameter (e.g., ?image_id=1)
    db: Session = Depends(get_db),
    user=Depends(get_current_user) # Requires user authentication
):
    """
    Deletes an annotation by its ID.
    This endpoint enforces security rules: only allows deletion if the original
    detection confidence was below threshold OR if it's a manual/edited annotation.
    """
    # Calls delete_annotation_from_db from ml.py, which contains the deletion logic and security checks.
    delete_annotation_from_db(db, annotation_id, user["sub"], image_id)
    return {"msg": "Annotation deleted successfully."}


@app.get("/history/", response_model=PaginatedImageHistory, tags=["Annotation Management"])
def get_user_history(
    page: int = Query(1, ge=1, description="Page number, starting from 1"), # Pagination: current page
    limit: int = Query(3, ge=1, le=100, description="Items per page"), # Pagination: items per page
    db: Session = Depends(get_db),
    user=Depends(get_current_user) # Requires user authentication
):
    """
    Retrieves a paginated list of images and their annotations for the authenticated user.
    Includes image details and a count of total items for pagination.
    """
    username = user["sub"]
    
    # Calculate skip (offset) based on page and limit for pagination.
    skip = (page - 1) * limit
    
    # Get the total count of images for the user *before* applying pagination, for 'totalPages' calculation.
    total_count = db.query(models.Image).filter_by(username=username).count()
    
    # Query images for the current page, efficiently loading their related annotations.
    user_images_query = db.query(models.Image).options(joinedload(models.Image.annotations)).filter_by(username=username)
    
    # Apply pagination (offset and limit) to the query.
    user_images = user_images_query.offset(skip).limit(limit).all()
    
    # Format the retrieved data into Pydantic models for the response.
    history_items = []
    for img_record in user_images:
        # Convert SQLAlchemy Annotation objects to Pydantic AnnotationHistoryItem
        annotations_for_image = [
            AnnotationHistoryItem(
                id=ann.id,
                label=ann.label,
                box=[ann.x1, ann.y1, ann.x2, ann.y2], # Convert x1,y1,x2,y2 to a list [x1,y1,x2,y1]
                confidence=ann.confidence,
                source_type=ann.source_type
            )
            for ann in img_record.annotations # Access the relationship to get annotations
        ]
        
        # Create an ImageHistoryItem for each image, including its annotations
        history_items.append(ImageHistoryItem(
            id=img_record.id,
            filename=img_record.filename,
            annotations=annotations_for_image
        ))
        
    # Return the paginated data with total count and current page items.
    return PaginatedImageHistory(total_count=total_count, items=history_items)


@app.delete("/images/{image_id}", tags=["Image Management"])
def delete_image(
    image_id: int,
    db: Session = Depends(get_db),
    user=Depends(get_current_user)
):
    """
    Deletes an image and all its associated annotations.
    Ensures the image belongs to the authenticated user.
    """
    # Find the image record to be deleted, verifying ownership.
    image_to_delete = db.query(Image).filter_by(id=image_id, username=user["sub"]).first()
    
    if not image_to_delete:
        raise HTTPException(status_code=404, detail="Image not found or not owned by user.")
    
    # Delete the Image record from the database.
    # Due to 'cascade="all, delete-orphan"' in models.py (Image.annotations relationship),
    # all associated Annotation records will also be deleted automatically.
    db.delete(image_to_delete)
    db.commit()

    # Also delete the physical image file from the uploads directory.
    file_path = os.path.join(UPLOAD_DIR, image_to_delete.filename)
    if os.path.exists(file_path):
        os.remove(file_path)
    else:
        print(f"WARNING: Image file not found on disk for deletion: {file_path}")
        
    return {"msg": f"Image (ID: {image_id}) and all its annotations deleted successfully."}

# Endpoint to serve profile pictures ---
@app.get("/profile_pics/{filename}", tags=["User Profile"])
async def serve_profile_pic(filename: str):
    """
    Serves static profile picture files from the 'profile_pics' directory.
    """
    file_path = os.path.join(PROFILE_PICS_UPLOAD_DIR, filename)
    
    if os.path.exists(file_path):
        return FileResponse(file_path)
    raise HTTPException(status_code=404, detail="Profile picture not found.")

@app.get("/uploads/{filename}", tags=["Image Serving"])
async def serve_image(filename: str):
    """
    Serves static image files from the 'uploads' directory.
    Frontend applications use this URL to display images uploaded via /detect/.
    """
    file_path = os.path.join(UPLOAD_DIR, filename)

    if os.path.exists(file_path):
        return FileResponse(file_path)
    raise HTTPException(status_code=404, detail="Image not found.")
