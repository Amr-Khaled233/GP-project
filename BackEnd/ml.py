import cv2
import numpy as np
from ultralytics import YOLO
from fastapi import UploadFile, HTTPException
import os
import uuid
from sqlalchemy.orm import Session
from models import Image, Annotation, AnnotationInput
from typing import List

# --- Configuration ---
# Define the confidence threshold for distinguishing 'certain' from 'uncertain' detections.
# This value is used for server-side security checks.
CONFIDENCE_THRESHOLD = 0.7 

# Define the directory where uploaded images will be stored.
# This needs to be consistent with UPLOAD_DIR in main.py.
UPLOAD_DIR = "uploads" 
# --- End Configuration ---

# Initialize the YOLO model from the pre-trained weights.
# Ensure 'yolov8n.pt' is in the same directory as this script or provide its full path.
model = YOLO("yolov8n.pt")


async def run_detection(
    file: UploadFile,
    db: Session, # Dependency-injected database session from main.py
    username: str # User's username from the authenticated token
):
    """
    Saves the uploaded image permanently to the server, creates an Image record in the database,
    runs object detection using YOLO, and then *immediately saves all initial detections*
    (with IDs and confidence) to the database.
    
    Returns:
        A dictionary containing the image's database ID, its unique filename on the server,
        and a list of all detected annotations (including their IDs and confidence) for the frontend.
    """
    unique_filename = f"{uuid.uuid4()}_{file.filename}"
    file_path = os.path.join(UPLOAD_DIR, unique_filename)

    try:
        with open(file_path, "wb") as buffer:
            buffer.write(await file.read())
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not save file: {e}")

    db_image = Image(filename=unique_filename, username=username)
    db.add(db_image)
    db.commit()
    db.refresh(db_image)

    img = cv2.imread(file_path)
    if img is None:
        os.remove(file_path)
        db.delete(db_image)
        db.commit()
        raise HTTPException(status_code=400, detail="Could not process image file. It might be corrupted or an unsupported format.")

    results = model(img)[0] 

    all_detected_annotations_for_frontend = []
    annotations_to_save_initially = [] 

    for box, cls, conf in zip(results.boxes.xyxy, results.boxes.cls, results.boxes.conf):
        x1, y1, x2, y2 = map(int, box)
        label = model.names[int(cls)]
        confidence = float(conf)

        db_annotation = Annotation(
            username=username,
            label=label,
            x1=x1, y1=y1, x2=x2, y2=y2,
            confidence=confidence,
            source_type="detected", # Explicitly set source_type
            image_id=db_image.id
        )
        annotations_to_save_initially.append(db_annotation)
        
        # This part of the dictionary is sent to the frontend before DB commit and refresh
        # So we won't have the DB-assigned ID here initially.
        # The frontend will then receive the full data after DB refresh.
        entry_for_frontend = {
            "label": label,
            "box": [x1, y1, x2, y2],
            "confidence": confidence,
            "source_type": "detected" # Explicitly set source_type for frontend too
        }
        all_detected_annotations_for_frontend.append(entry_for_frontend)
    
    db.add_all(annotations_to_save_initially)
    db.commit()
    
    # After commit, refresh annotations_to_save_initially to get their IDs
    for ann in annotations_to_save_initially:
        db.refresh(ann)
    
    # Now, assign the actual database IDs to the frontend list
    for i, ann_for_fe in enumerate(all_detected_annotations_for_frontend):
        ann_for_fe['id'] = annotations_to_save_initially[i].id
    
    return {
        "image_id": db_image.id,
        "image_filename": unique_filename,
        "annotations": all_detected_annotations_for_frontend
    }


def save_or_update_annotation(
    db: Session,
    username: str,
    image_id: int,
    annotation_input: AnnotationInput
):
    """
    Creates a new annotation (if no ID is provided) or updates an existing one (if ID is provided).
    Enforces security rules for updating high-confidence detected annotations.
    """
    if annotation_input.id: # type: ignore
        existing_ann = db.query(Annotation).filter_by(
            id=annotation_input.id, # type: ignore
            image_id=image_id,
            username=username
        ).first()

        if not existing_ann:
            raise HTTPException(status_code=404, detail="Annotation not found or not owned by user.")
        
        # Check if the annotation is a high-confidence detected annotation
        # The check for existing_ann.confidence ensures it's not None
        if (existing_ann.source_type == "detected" and 
            existing_ann.confidence is not None and 
            existing_ann.confidence >= CONFIDENCE_THRESHOLD): # type: ignore
            raise HTTPException(status_code=403, detail="Cannot edit high-confidence (certain) detected annotations.")

        existing_ann.label = annotation_input.label
        existing_ann.x1, existing_ann.y1, existing_ann.x2, existing_ann.y2 = annotation_input.box
        existing_ann.source_type = "edited" # Mark as edited
        # Confidence can be updated or kept if it was a manual annotation, 
        # but for an edited detected one, we keep original confidence or default.
        # For simplicity, if editing a low-conf detected, its conf remains as is.
        # If it was manual, its confidence was 1.0, it remains 1.0.
        
        db.commit()
        db.refresh(existing_ann)
        return existing_ann
    else:
        new_ann = Annotation(
            username=username,
            label=annotation_input.label,
            x1=annotation_input.box[0], y1=annotation_input.box[1],
            x2=annotation_input.box[2], y2=annotation_input.box[3],
            confidence=annotation_input.confidence if annotation_input.confidence is not None else 1.0, # type: ignore
            source_type="manual", # Mark as manual
            image_id=image_id
        )
        db.add(new_ann)
        db.commit()
        db.refresh(new_ann)
        return new_ann


def delete_annotation_from_db(
    db: Session,
    annotation_id: int,
    username: str,
    image_id: int
):
    """
    Deletes an annotation from the database.
    Enforces that high-confidence detected annotations cannot be deleted.
    """
    annotation_to_delete = db.query(Annotation).filter_by(
        id=annotation_id,
        image_id=image_id,
        username=username
    ).first()
    
    if not annotation_to_delete:
        raise HTTPException(status_code=404, detail="Annotation not found or not owned by user.")
    
    # Check if the annotation is a high-confidence detected annotation
    # The check for annotation_to_delete.confidence ensures it's not None
    if (annotation_to_delete.source_type == "detected" and 
        annotation_to_delete.confidence is not None and 
        annotation_to_delete.confidence >= CONFIDENCE_THRESHOLD): # type: ignore
        raise HTTPException(status_code=403, detail="Cannot delete high-confidence (certain) detected annotations.")
    
    db.delete(annotation_to_delete)
    db.commit()
    return {"msg": "Annotation deleted."}