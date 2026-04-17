// API Configuration
const API_BASE_URL = 'http://localhost:8000';

// Global State
let currentUser = null;
let accessToken = null;
let refreshToken = null;
let currentImage = null; // Stores the currently displayed image data (from /detect API response)
let annotations = []; // Stores annotations for the currentImage
let isDrawing = false; // Flag for manual annotation drawing
let newAnnotationBox = null; // Stores coordinates for a new manual annotation being drawn
let imageElement = null; // Reference to the <img> element inside annotation-canvas
let canvasContainer = null; // Reference to the .annotation-canvas-container
let annotationToEdit = null; // Stores the annotation object being edited via modal
let annotationToDelete = null; // Stores the annotation object slated for deletion
let imageToDeleteFromHistory = null; // Stores the ID of the image to delete from history

// DOM Elements (expanded for all elements used in the previous version)
const loadingScreen = document.getElementById('loading-screen');
const authContainer = document.getElementById('auth-container');
const dashboardContainer = document.getElementById('dashboard-container');
const errorContainer = document.getElementById('error-container'); // Main error container for dashboard
const errorMessageDiv = document.getElementById('error-message'); // Specific message inside errorContainer

// Modals and their elements
const annotationInputModal = document.getElementById('annotation-input-modal');
const closeAnnotationModalBtn = document.getElementById('close-annotation-modal');
const cancelAnnotationBtn = document.getElementById('cancel-annotation-btn');
const annotationInputForm = document.getElementById('annotation-input-form');
const annotationLabelInput = document.getElementById('annotation-label');
const annotationSubmitBtn = document.querySelector('#annotation-input-form button[type="submit"]');

const imageModal = document.getElementById('image-modal'); // For history image details
const closeModalBtn = document.getElementById('close-modal');

// NEW: Confirmation Modal elements
const confirmationModal = document.getElementById('confirmation-modal');
const confirmationModalTitle = document.getElementById('confirmation-modal-title');
const confirmationModalMessage = document.getElementById('confirmation-modal-message');
const confirmActionBtn = document.getElementById('confirm-action-btn');
const cancelActionBtn = document.getElementById('cancel-action-btn');
const closeConfirmationModalBtn = document.getElementById('close-confirmation-modal');

// NEW: Annotation List on the Right Sidebar
const currentAnnotationsList = document.getElementById('current-annotations-list');

// Event listener reference for dynamic submit handlers on annotation modal
let currentAnnotationSubmitHandler = null;
// NEW: Event listener reference for dynamic submit handler on confirmation modal
let currentConfirmationAction = null;


// Initialize the application on DOMContentLoaded
document.addEventListener('DOMContentLoaded', async () => {
    console.log("DOMContentLoaded: Application starting up.");
    // Initialize Lucide icons for dynamic elements
    lucide.createIcons();
    
    // Check for existing tokens in localStorage
    accessToken = localStorage.getItem('access_token');
    refreshToken = localStorage.getItem('refresh_token');
    
    // Attempt to fetch user profile if tokens exist, otherwise show auth screen
    if (accessToken) {
        try {
            await fetchUserProfile();
            showDashboard();
        } catch (error) {
            console.error('Failed to fetch user profile:', error);
            showAuth(); // Fallback to auth if profile fetch fails (e.g., token expired)
        }
    } else {
        showAuth();
    }
    
    // Hide loading screen after a short delay
    setTimeout(() => {
        loadingScreen.classList.add('hidden');
    }, 500); // Shorter delay for quicker feel
    
    setupEventListeners();
    console.log("DOMContentLoaded: Event listeners setup complete.");
});

// --- UI State Management Functions ---

function showAuth() {
    console.log("Showing Auth screen.");
    authContainer.classList.remove('hidden');
    dashboardContainer.classList.add('hidden');
}

function showDashboard() {
    console.log("Showing Dashboard screen.");
    authContainer.classList.add('hidden');
    dashboardContainer.classList.remove('hidden');
    
    if (currentUser) {
        document.getElementById('user-name').textContent = currentUser.username;
        loadUserProfile(); // Load profile data into the profile tab
    }
}

// --- API Helper Functions with Token Refresh Logic ---

async function apiCall(url, options = {}) {
    console.log(`API Call: ${options.method || 'GET'} ${url}`);
    let response = await fetch(url, {
        ...options,
        headers: {
            ...options.headers,
            'Authorization': `Bearer ${accessToken}`, // Add Bearer token
        },
    });

    // If 401 Unauthorized, attempt to refresh token
    if (response.status === 401) {
        console.warn("API Call: Received 401 Unauthorized. Attempting token refresh.");
        const refreshSuccess = await refreshTokens();
        if (refreshSuccess) {
            console.log("API Call: Token refreshed successfully. Retrying original request.");
            // Retry the original request with the new access token
            response = await fetch(url, {
                ...options,
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                },
            });
        } else {
            console.error("API Call: Token refresh failed. Forcing logout.");
            handleLogout(); // Force logout if refresh fails
            throw new Error('Authentication failed: Could not refresh token'); // Propagate error
        }
    }
    console.log(`API Call: ${url} responded with status ${response.status}`);
    return response;
}

async function refreshTokens() {
    console.log("Attempting to refresh tokens.");
    if (!refreshToken) {
        console.warn("No refresh token available for refresh attempt.");
        return false;
    }

    try {
        const response = await fetch(`${API_BASE_URL}/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: refreshToken }),
        });

        if (response.ok) {
            const data = await response.json();
            accessToken = data.access_token;
            refreshToken = data.refresh_token;
            localStorage.setItem('access_token', accessToken);
            localStorage.setItem('refresh_token', refreshToken);
            console.log("Tokens successfully refreshed.");
            return true;
        } else {
            console.error("Token refresh failed with status:", response.status, await response.text());
        }
    } catch (error) {
        console.error('Failed to refresh tokens:', error);
    }
    return false;
}

async function fetchUserProfile() {
    console.log("Fetching user profile.");
    // Uses apiCall to automatically handle token refresh
    const response = await apiCall(`${API_BASE_URL}/users/me/profile`);

    if (response.ok) {
        currentUser = await response.json();
        console.log("User profile fetched:", currentUser.username);
    } else {
        console.error("Failed to fetch user profile, status:", response.status);
        throw new Error('Failed to fetch user profile'); // Propagate error to trigger logout if needed
    }
}

// --- Event Listeners Setup ---

function setupEventListeners() {
    console.log("Setting up all event listeners...");
    
    // Auth form toggles
    document.getElementById('show-register').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('login-form').classList.add('hidden');
        document.getElementById('register-form').classList.remove('hidden');
    });
    document.getElementById('show-login').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('register-form').classList.add('hidden');
        document.getElementById('login-form').classList.remove('hidden');
    });

    // Auth forms submission
    document.getElementById('login-form-element').addEventListener('submit', handleLogin);
    document.getElementById('register-form-element').addEventListener('submit', handleRegister);

    // Sidebar Navigation
    document.querySelectorAll('.nav-item[data-tab]').forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault(); // Prevent default link behavior
            const tab = e.currentTarget.dataset.tab;
            switchTab(tab);
        });
    });

    // Logout Button
    document.getElementById('logout-btn').addEventListener('click', handleLogout);

    // Annotate Tab: Image Upload
    document.getElementById('browse-btn').addEventListener('click', (e) => {
        e.preventDefault(); // Prevent accidental form submission
        document.getElementById('image-upload').click(); // Trigger hidden file input click
    });
    document.getElementById('image-upload').addEventListener('change', handleImageUpload); // Handle file selection
    document.getElementById('upload-new-btn').addEventListener('click', (e) => {
        e.preventDefault(); // Prevent accidental form submission
        resetToUpload(); // Reset UI to allow new image upload
        hideError(errorMessageDiv); // Clear any previous errors
    });

    // Annotate Tab: Drag and Drop
    const uploadArea = document.getElementById('upload-area');
    uploadArea.addEventListener('dragover', handleDragOver);
    uploadArea.addEventListener('dragleave', handleDragLeave);
    uploadArea.addEventListener('drop', handleDrop);

    // Profile Tab: Profile Information Management
    document.getElementById('edit-profile-btn').addEventListener('click', (e) => {
        e.preventDefault();
        toggleProfileEdit();
    });
    document.getElementById('cancel-edit-btn').addEventListener('click', (e) => {
        e.preventDefault();
        cancelProfileEdit();
    });
    document.getElementById('profile-edit-form').addEventListener('submit', handleProfileUpdate);
    
    // Profile Tab: Password Change Management
    document.getElementById('change-password-btn').addEventListener('click', (e) => {
        e.preventDefault();
        togglePasswordChange();
    });
    document.getElementById('cancel-password-btn').addEventListener('click', (e) => {
        e.preventDefault();
        cancelPasswordChange();
    });
    document.getElementById('password-change-form').addEventListener('submit', handlePasswordChange);
    
    // Profile Tab: Profile Picture Upload
    document.getElementById('profile-pic-upload').addEventListener('change', handleProfilePicUpload); 

    // Annotation Input Modal Controls (for manual add, edit)
    closeAnnotationModalBtn.addEventListener('click', closeAnnotationModal);
    cancelAnnotationBtn.addEventListener('click', closeAnnotationModal);
    // Initialize default submit handler
    currentAnnotationSubmitHandler = handleAnnotationSubmit;
    annotationInputForm.addEventListener('submit', currentAnnotationSubmitHandler); 

    // Image Detail Modal Controls (for history items)
    closeModalBtn.addEventListener('click', closeImageModal);

    // NEW: Confirmation Modal Controls
    closeConfirmationModalBtn.addEventListener('click', closeConfirmationModal);
    cancelActionBtn.addEventListener('click', closeConfirmationModal);
    confirmActionBtn.addEventListener('click', () => {
        if (currentConfirmationAction) {
            currentConfirmationAction(); // Execute the stored action
        }
        closeConfirmationModal(); // Close modal after action
    });

    // Universal Modal Overlay Click to close modals
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) { // Ensure only clicks directly on overlay, not children
                if (!annotationInputModal.classList.contains('hidden')) {
                    closeAnnotationModal();
                } else if (!imageModal.classList.contains('hidden')) {
                    closeImageModal();
                } else if (!confirmationModal.classList.contains('hidden')) { // NEW
                    closeConfirmationModal(); // NEW
                }
            }
        });
    });
    console.log("All event listeners set up.");
};

// --- Authentication Functions ---

async function handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('login-username').value;
    const password = document.getElementById('login-password').value;
    const loginBtn = document.getElementById('login-btn');
    const errorDiv = document.getElementById('login-error');
    
    setButtonLoading(loginBtn, true);
    hideError(errorDiv);
    
    try {
        const formData = new FormData();
        formData.append('username', username);
        formData.append('password', password);

        const response = await fetch(`${API_BASE_URL}/token`, {
            method: 'POST',
            body: formData,
        });

        if (response.ok) {
            const data = await response.json();
            accessToken = data.access_token;
            refreshToken = data.refresh_token;
            localStorage.setItem('access_token', accessToken);
            localStorage.setItem('refresh_token', refreshToken);
            await fetchUserProfile();
            showDashboard();
        } else {
            const errorData = await response.json();
            showError(errorDiv, errorData.detail || 'Invalid credentials');
        }
    } catch (error) {
        showError(errorDiv, 'Login failed. Please try again.');
    } finally {
        setButtonLoading(loginBtn, false);
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('register-username').value;
    const password = document.getElementById('register-password').value;
    const email = document.getElementById('register-email').value;
    const fullName = document.getElementById('register-fullname').value;
    const registerBtn = document.getElementById('register-btn');
    const errorDiv = document.getElementById('register-error');
    
    setButtonLoading(registerBtn, true);
    hideError(errorDiv);
    
    try {
        const response = await fetch(`${API_BASE_URL}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username,
                password,
                email: email || null,
                full_name: fullName || null,
            }),
        });

        if (response.ok) {
            const data = await response.json();
            accessToken = data.access_token;
            refreshToken = data.refresh_token;
            localStorage.setItem('access_token', accessToken);
            localStorage.setItem('refresh_token', refreshToken);
            await fetchUserProfile();
            showDashboard();
        } else {
            const errorData = await response.json();
            showError(errorDiv, errorData.detail || 'Registration failed');
        }
    } catch (error) {
        showError(errorDiv, 'Registration failed. Please try again.');
    } finally {
        setButtonLoading(registerBtn, false);
    }
}

async function handleLogout() {
    if (refreshToken) {
        try {
            await fetch(`${API_BASE_URL}/logout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token: refreshToken }),
            });
        } catch (error) {
            console.error('Logout error:', error);
        }
    }
    currentUser = null;
    accessToken = null;
    refreshToken = null;
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    showAuth();
}

// --- Tab Navigation ---

function switchTab(tabName) {
    // Update navigation active state
    document.querySelectorAll('.nav-item[data-tab]').forEach(item => {
        item.classList.remove('active');
    });
    document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');
    
    // Show/hide tab content
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
    });
    document.getElementById(`${tabName}-tab`).classList.add('active');
    
    // Load tab-specific content
    if (tabName === 'history') {
        loadHistory();
    } else if (tabName === 'profile') {
        loadUserProfile();
    }
    hideError(errorMessageDiv); // Clear general errors when switching tabs
}

// --- Image Upload and Processing ---

function handleDragOver(e) {
    e.preventDefault();
    e.currentTarget.classList.add('dragover');
    e.dataTransfer.dropEffect = 'copy';
}

function handleDragLeave(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('dragover');
}

function handleDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('dragover');
    const files = e.dataTransfer.files;
    if (files.length > 0 && files[0].type.startsWith('image/')) {
        processImageFile(files[0]);
    } else {
        showError(errorMessageDiv, "Please drop an image file (JPG, PNG, GIF).");
    }
}

function handleImageUpload(e) {
    e.preventDefault(); // Prevent potential form submission
    const file = e.target.files[0];
    if (file && file.type.startsWith('image/')) {
        processImageFile(file);
    } else {
        showError(errorMessageDiv, "Please select an image file (JPG, PNG, GIF).");
    }
    e.target.value = ''; // Clear file input value
}

async function processImageFile(file) {
    const uploadContent = document.querySelector('.upload-content');
    const uploadLoading = document.getElementById('upload-loading');
    const uploadSection = document.getElementById('upload-section');
    const annotationSection = document.getElementById('annotation-section');

    // Show loading state, hide upload content, and hide annotation section
    uploadContent.classList.add('hidden');
    uploadLoading.classList.remove('hidden');
    annotationSection.classList.add('hidden'); // Ensure annotation section is hidden during processing
    hideError(errorMessageDiv); // Clear any existing errors

    try {
        const formData = new FormData();
        formData.append('file', file);

        const response = await apiCall(`${API_BASE_URL}/detect/`, {
            method: 'POST',
            body: formData,
        });

        if (response.ok) {
            const result = await response.json();
            currentImage = result;
            // Ensure annotations are correctly mapped with IDs and source_type
            annotations = result.annotations.map(ann => ({
                id: ann.id,
                label: ann.label,
                box: ann.box,
                confidence: ann.confidence,
                source_type: ann.source_type || 'detected' 
            }));
            
            // Transition UI to annotation view
            uploadSection.classList.add('hidden');
            annotationSection.classList.remove('hidden');
            
            // Setup canvas and render annotations
            setupAnnotationCanvas();
            updateAnnotationStats();

            // Reset upload area's internal display state for next time it's shown
            uploadLoading.classList.add('hidden');
            uploadContent.classList.remove('hidden');
        } else {
            const errorData = await response.json();
            showError(errorMessageDiv, errorData.detail || 'Failed to process image');
            resetToUpload(); // Revert to upload state on error
        }
    } catch (error) {
        showError(errorMessageDiv, 'Failed to upload image due to network or server issues. Please try again.');
        resetToUpload(); // Revert to upload state on network error
    }
}

function resetUploadState() {
    // This function specifically resets the visual state of the upload box's internal elements
    const uploadContent = document.querySelector('.upload-content');
    const uploadLoading = document.getElementById('upload-loading');
    
    uploadLoading.classList.add('hidden');
    uploadContent.classList.remove('hidden');
}

function resetToUpload() {
    // This function resets the entire annotation view back to the upload screen
    document.getElementById('image-upload').value = ''; // Clear file input
    document.getElementById('upload-section').classList.remove('hidden'); // Show upload section
    document.getElementById('annotation-section').classList.add('hidden'); // Hide annotation section
    currentImage = null; // Clear current image data
    annotations = []; // Clear annotations data
    
    resetUploadState(); // Reset the visual elements inside the upload box
    clearNewAnnotationBox(); // Ensure any manual drawing box is cleared

    // Remove canvas event listeners to prevent issues if canvas is reused without full re-init
    if (canvasContainer) {
        canvasContainer.removeEventListener('mousedown', handleCanvasMouseDown);
        canvasContainer.removeEventListener('mousemove', handleCanvasMouseMove);
        canvasContainer.removeEventListener('mouseup', handleCanvasMouseUp);
        canvasContainer.removeEventListener('mouseout', handleCanvasMouseUp); // Added for safety
        canvasContainer.ondragstart = null; // Prevent default drag behavior on container
    }
    if (imageElement) {
        imageElement.ondragstart = null; // Prevent default drag behavior on image
    }
    // Also clear the annotations list on reset
    currentAnnotationsList.innerHTML = '<p class="empty-list-message">No annotations yet.</p>';
}

// --- Annotation Canvas Setup and Interactions ---

function setupAnnotationCanvas() {
    const canvas = document.getElementById('annotation-canvas');
    const image = document.getElementById('annotation-image');
    
    imageElement = image;
    canvasContainer = canvas;
    
    image.src = `${API_BASE_URL}/uploads/${currentImage.image_filename}`;
    image.onload = () => {
        renderAnnotations();
        setupCanvasInteractions();
    };
    image.onerror = () => { // Handle image loading errors
        showError(errorMessageDiv, `Failed to load image '${currentImage.image_filename}' for annotation. Please try another file.`);
        resetToUpload();
    };
    image.ondragstart = () => false; // Prevent dragging the image
}

function setupCanvasInteractions() {
    const canvas = canvasContainer;
    
    // Remove existing listeners to prevent duplicates if function is called multiple times
    canvas.removeEventListener('mousedown', handleCanvasMouseDown);
    canvas.removeEventListener('mousemove', handleCanvasMouseMove);
    canvas.removeEventListener('mouseup', handleCanvasMouseUp);
    canvas.removeEventListener('mouseout', handleCanvasMouseUp); // End drawing if mouse leaves canvas
    canvas.ondragstart = () => false; // Prevent dragging the canvas itself

    // Add new listeners
    canvas.addEventListener('mousedown', handleCanvasMouseDown);
    canvas.addEventListener('mousemove', handleCanvasMouseMove);
    canvas.addEventListener('mouseup', handleCanvasMouseUp);
    canvas.addEventListener('mouseout', handleCanvasMouseUp); // Treat mouse out as mouse up to finalize drawing
}

function handleCanvasMouseDown(e) {
    e.preventDefault(); // Crucial: Prevent default browser drag/selection behavior
    if (e.button !== 0 || isDrawing) return; // Only left-click, not already drawing

    const rect = imageElement.getBoundingClientRect(); // Actual image dimensions on screen
    const canvasRect = canvasContainer.getBoundingClientRect(); // Bounding box of the annotation-canvas-container
    
    // Calculate mouse position relative to the image
    const imageOffsetX = (canvasRect.width - rect.width) / 2;
    const imageOffsetY = (canvasRect.height - rect.height) / 2;

    const mouseX = e.clientX - canvasRect.left;
    const mouseY = e.clientY - canvasRect.top;
    
    const startImageX = Math.max(0, Math.min(rect.width, mouseX - imageOffsetX));
    const startImageY = Math.max(0, Math.min(rect.height, mouseY - imageOffsetY));
    
    // Convert to original image pixel coordinates
    const scaleX = imageElement.naturalWidth / rect.width;
    const scaleY = imageElement.naturalHeight / rect.height;
    
    const startX = Math.round(startImageX * scaleX);
    const startY = Math.round(startImageY * scaleY);

    isDrawing = true;
    newAnnotationBox = { startX, startY, endX: startX, endY: startY };
    
    canvasContainer.style.cursor = 'crosshair';
}

function handleCanvasMouseMove(e) {
    if (!isDrawing || !newAnnotationBox) return;
    
    e.preventDefault(); // Prevent default browser selection behavior during drag

    const rect = imageElement.getBoundingClientRect();
    const canvasRect = canvasContainer.getBoundingClientRect();
    
    const imageOffsetX = (canvasRect.width - rect.width) / 2;
    const imageOffsetY = (canvasRect.height - rect.height) / 2;

    const mouseX = e.clientX - canvasRect.left;
    const mouseY = e.clientY - canvasRect.top;
    
    // Constrain mouse position to image boundaries
    const currentImageX = Math.max(0, Math.min(rect.width, mouseX - imageOffsetX));
    const currentImageY = Math.max(0, Math.min(rect.height, mouseY - imageOffsetY));
    
    // Convert to original image pixel coordinates
    const scaleX = imageElement.naturalWidth / rect.width;
    const scaleY = imageElement.naturalHeight / rect.height;
    
    newAnnotationBox.endX = Math.round(currentImageX * scaleX);
    newAnnotationBox.endY = Math.round(currentImageY * scaleY);
    
    renderNewAnnotationBox();
}

function handleCanvasMouseUp() {
    if (!isDrawing) return;
    
    isDrawing = false;
    canvasContainer.style.cursor = 'default';
    
    if (!newAnnotationBox) {
        clearNewAnnotationBox();
        return;
    }

    const width = Math.abs(newAnnotationBox.endX - newAnnotationBox.startX);
    const height = Math.abs(newAnnotationBox.endY - newAnnotationBox.startY);
    
    // Minimum size for a valid box
    if (width > 5 && height > 5) {
        showAnnotationInputModal(null, newAnnotationBox); // Pass newBoxCoords for new annotations
    } else {
        newAnnotationBox = null;
        clearNewAnnotationBox();
    }
}

function renderNewAnnotationBox() {
    if (!newAnnotationBox || !imageElement) return;
    
    const overlay = document.getElementById('new-annotation-overlay');
    overlay.classList.remove('hidden');
    
    const rect = imageElement.getBoundingClientRect(); // Actual image dimensions on screen
    const canvasRect = canvasContainer.getBoundingClientRect(); // Bounding box of the annotation-canvas-container
    
    // Calculate display coordinates relative to the annotation-canvas-container,
    // considering the actual image's position within it (due to object-fit: contain)
    const imageOffsetX = (canvasRect.width - rect.width) / 2;
    const imageOffsetY = (canvasRect.height - rect.height) / 2;

    const scaleX = rect.width / imageElement.naturalWidth;
    const scaleY = rect.height / imageElement.naturalHeight;
    
    // Convert newAnnotationBox (in original image pixels) to display pixels
    const x1 = Math.min(newAnnotationBox.startX, newAnnotationBox.endX) * scaleX;
    const y1 = Math.min(newAnnotationBox.startY, newAnnotationBox.endY) * scaleY;
    const x2 = Math.max(newAnnotationBox.startX, newAnnotationBox.endX) * scaleX;
    const y2 = Math.max(newAnnotationBox.startY, newAnnotationBox.endY) * scaleY;
    
    const boxElement = document.querySelector('.new-annotation-box') || document.createElement('div');
    boxElement.className = 'new-annotation-box';
    boxElement.style.left = `${imageOffsetX + x1}px`;
    boxElement.style.top = `${imageOffsetY + y1}px`;
    boxElement.style.width = `${x2 - x1}px`;
    boxElement.style.height = `${y2 - y1}px`;
    
    overlay.innerHTML = '';
    overlay.appendChild(boxElement);
}

function clearNewAnnotationBox() {
    const overlay = document.getElementById('new-annotation-overlay');
    overlay.classList.add('hidden');
    overlay.innerHTML = '';
    newAnnotationBox = null;
}

// --- Annotation Rendering on Canvas Overlay and List ---

function renderAnnotations() {
    const overlay = document.getElementById('annotations-overlay');
    overlay.innerHTML = ''; // Clear existing annotations on canvas
    currentAnnotationsList.innerHTML = ''; // Clear existing annotations in the list

    if (!imageElement || !annotations.length) {
        currentAnnotationsList.innerHTML = '<p class="empty-list-message">No annotations yet.</p>';
        return;
    }
    
    const rect = imageElement.getBoundingClientRect(); // Actual image dimensions on screen
    const canvasRect = canvasContainer.getBoundingClientRect(); // Bounding box of the canvas container
    
    // Calculate image offset within its container to correctly position annotations
    const imageOffsetX = (canvasRect.width - rect.width) / 2;
    const imageOffsetY = (canvasRect.height - rect.height) / 2;

    const scaleX = rect.width / imageElement.naturalWidth;
    const scaleY = rect.height / imageElement.naturalHeight;

    annotations.forEach(annotation => {
        const [x1, y1, x2, y2] = annotation.box;
        
        const displayX = x1 * scaleX;
        const displayY = y1 * scaleY;
        const displayWidth = (x2 - x1) * scaleX;
        const displayHeight = (y2 - y1) * scaleY;
        
        const boxElement = document.createElement('div');
        boxElement.className = `annotation-box ${getAnnotationClass(annotation)}`;
        boxElement.style.left = `${imageOffsetX + displayX}px`;
        boxElement.style.top = `${imageOffsetY + displayY}px`;
        boxElement.style.width = `${displayWidth}px`;
        boxElement.style.height = `${displayHeight}px`;
        boxElement.dataset.annotationId = annotation.id; // Store ID for lookup

        // Label
        const labelElement = document.createElement('div');
        labelElement.className = 'annotation-label';
        labelElement.textContent = annotation.label;
        if (annotation.source_type === 'detected' && typeof annotation.confidence === 'number') {
            labelElement.textContent += ` (${Math.round(annotation.confidence * 100)}%)`;
        }
        boxElement.appendChild(labelElement);
        
        // Actions (Edit/Delete buttons) - still kept for mouse hover on box
        if (canEditAnnotation(annotation)) {
            const actionsElement = document.createElement('div');
            actionsElement.className = 'annotation-actions';
            
            const editBtn = document.createElement('button');
            editBtn.className = 'annotation-action edit';
            editBtn.innerHTML = '<i data-lucide="edit-3"></i>';
            editBtn.title = "Edit Annotation";
            editBtn.onclick = (e) => {
                e.stopPropagation(); // Prevent canvas mousedown
                editAnnotation(annotation);
            };
            
            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'annotation-action delete';
            deleteBtn.innerHTML = '<i data-lucide="trash-2"></i>';
            deleteBtn.title = "Delete Annotation";
            deleteBtn.onclick = (e) => {
                e.stopPropagation(); // Prevent canvas mousedown
                confirmDeleteAnnotation(annotation);
            };
            
            actionsElement.appendChild(editBtn);
            actionsElement.appendChild(deleteBtn);
            boxElement.appendChild(actionsElement);
        }
        
        overlay.appendChild(boxElement);

        // Render in the right-hand list
        const listItem = document.createElement('div');
        // IMPORTANT: Use the correct class for the list item based on getAnnotationClass
        listItem.className = `modal-annotation-item ${getAnnotationClass(annotation)}`;
        listItem.dataset.annotationId = annotation.id; // Store ID for linking
        
        listItem.innerHTML = `
            <div class="modal-annotation-header">
                <span class="modal-annotation-label">${annotation.label}</span>
                ${annotation.source_type === 'detected' && typeof annotation.confidence === 'number' ? `<span class="modal-annotation-confidence">${Math.round(annotation.confidence * 100)}%</span>` : ''}
            </div>
            <div class="modal-annotation-type">
                ${annotation.source_type === 'detected' ? 'Auto-detected' : 
                  annotation.source_type === 'manual' ? 'Manual' : 'Edited'}
            </div>
            <div class="modal-annotation-actions">
                ${canEditAnnotation(annotation) ? `
                    <button class="list-action edit-action" title="Edit">
                        <i data-lucide="edit-3"></i>
                    </button>
                    <button class="list-action delete-action" title="Delete">
                        <i data-lucide="trash-2"></i>
                    </button>
                ` : ''}
            </div>
        `;
        
        currentAnnotationsList.appendChild(listItem);
        
        // Add event listeners for list item actions
        if (canEditAnnotation(annotation)) {
            listItem.querySelector('.edit-action').addEventListener('click', (e) => {
                e.stopPropagation();
                editAnnotation(annotation);
            });
            listItem.querySelector('.delete-action').addEventListener('click', (e) => {
                e.stopPropagation();
                confirmDeleteAnnotation(annotation);
            });
        }
        
        // Add hover effect for list item -> box highlighting
        listItem.addEventListener('mouseenter', () => highlightBox(annotation.id, true));
        listItem.addEventListener('mouseleave', () => highlightBox(annotation.id, false));
    });
    
    lucide.createIcons(); // Re-initialize icons for new elements
}

function getAnnotationClass(annotation) {
    if (annotation.source_type === 'edited') { // If edited, it's purple
        return 'edited-annotation';
    }
    if (annotation.source_type === 'manual') { // If manual, it's green
        return 'manual';
    }
    if (typeof annotation.confidence === 'number' && annotation.confidence >= 0.7) {
        return 'high-confidence'; // Blue
    }
    return 'low-confidence'; // Red
}

function canEditAnnotation(annotation) {
    // Only allow editing/deleting if it's NOT a high-confidence detected annotation
    return !(annotation.source_type === 'detected' && typeof annotation.confidence === 'number' && annotation.confidence >= 0.7);
}

function highlightBox(annotationId, highlight) {
    const boxElement = document.querySelector(`.annotation-box[data-annotation-id="${annotationId}"]`);
    if (boxElement) {
        if (highlight) {
            boxElement.classList.add('highlight');
        } else {
            boxElement.classList.remove('highlight');
        }
    }
}

// --- Annotation Management (Modal-based) ---

function showAnnotationInputModal(annotationData = null, newBoxCoords = null) {
    annotationInputModal.classList.remove('hidden');
    hideError(errorMessageDiv); // Clear any previous errors

    resetAnnotationModalState(); // Ensure modal is reset to default

    if (annotationData && annotationData.id) {
        // Editing existing annotation
        annotationToEdit = annotationData;
        annotationLabelInput.value = annotationData.label;
        document.querySelector('#annotation-input-modal .modal-header h3').textContent = 'Edit Annotation';
        annotationSubmitBtn.textContent = 'Save Changes';
        annotationSubmitBtn.classList.remove('btn-success');
        annotationSubmitBtn.classList.add('btn-primary');
    } else if (newBoxCoords) {
        // Creating new manual annotation
        newAnnotationBox = newBoxCoords;
        annotationLabelInput.value = '';
        document.querySelector('#annotation-input-modal .modal-header h3').textContent = 'Add Annotation';
        annotationSubmitBtn.textContent = 'Add';
        // The submit handler is already `handleAnnotationSubmit` which checks `annotationToEdit` and `newAnnotationBox`
    }
    annotationLabelInput.focus();
}

function closeAnnotationModal() {
    annotationInputModal.classList.add('hidden');
    annotationLabelInput.value = '';
    annotationToEdit = null;
    newAnnotationBox = null;
    clearNewAnnotationBox(); // Ensure the temporary drawing box is cleared
    hideError(errorMessageDiv); // Clear any errors
    resetAnnotationModalState(); // Re-attach default submit handler
}

async function handleAnnotationSubmit(e) {
    e.preventDefault();
    const label = annotationLabelInput.value.trim();
    if (!label) {
        showError(errorMessageDiv, 'Annotation label cannot be empty.');
        return;
    }

    if (annotationToEdit) {
        await performEditAnnotation(annotationToEdit, label);
    } else if (newAnnotationBox && currentImage) {
        await performCreateManualAnnotation(label, newAnnotationBox);
    }
}

async function performCreateManualAnnotation(label, boxCoords) {
    const box = [
        Math.min(boxCoords.startX, boxCoords.endX),
        Math.min(boxCoords.startY, boxCoords.endY),
        Math.max(boxCoords.startX, boxCoords.endX),
        Math.max(boxCoords.startY, boxCoords.endY)
    ];

    try {
        const response = await apiCall(`${API_BASE_URL}/annotations/manual/?image_id=${currentImage.image_id}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                label,
                box,
                confidence: 1.0,
            }),
        });
        
        if (response.ok) {
            const result = await response.json();
            annotations.push({
                id: result.annotation_id,
                label,
                box,
                confidence: 1.0,
                source_type: 'manual' // New manual annotations are 'manual'
            });
            renderAnnotations();
            updateAnnotationStats();
            closeAnnotationModal();
            hideError(errorMessageDiv);
        } else {
            const errorData = await response.json();
            showError(errorMessageDiv, errorData.detail || 'Failed to create annotation.');
        }
    } catch (error) {
        showError(errorMessageDiv, 'Failed to create annotation. Please try again.');
    }
}

async function performEditAnnotation(annotation, newLabel) {
    try {
        const response = await apiCall(`${API_BASE_URL}/annotations/${annotation.id}?image_id=${currentImage.image_id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: annotation.id,
                label: newLabel,
                box: annotation.box, // Box remains same for label edit
                confidence: annotation.confidence,
            }),
        });
        
        if (response.ok) {
            const index = annotations.findIndex(a => a.id === annotation.id);
            if (index !== -1) {
                annotations[index].label = newLabel;
                // If it was detected (red) or manual (green), now it's edited (purple)
                if (annotations[index].source_type === 'detected' || annotations[index].source_type === 'manual') {
                    annotations[index].source_type = 'edited';
                }
                renderAnnotations();
                updateAnnotationStats();
            }
            closeAnnotationModal();
            hideError(errorMessageDiv);
        } else {
            const errorData = await response.json();
            showError(errorMessageDiv, errorData.detail || 'Failed to update annotation.');
        }
    } catch (error) {
        showError(errorMessageDiv, 'Failed to update annotation. Please try again.');
    }
}

function editAnnotation(annotation) {
    showAnnotationInputModal(annotation); // Reuses the modal for editing
}

function confirmDeleteAnnotation(annotation) {
    if (!currentImage || !currentImage.image_id) {
        showError(errorMessageDiv, 'No image selected for annotation deletion.');
        return;
    }

    annotationToDelete = annotation; // Store for the confirmation handler
    
    showConfirmationModal(
        'Confirm Annotation Deletion', 
        `Are you sure you want to delete the annotation "${annotation.label}"? This action cannot be undone.`, 
        'Delete', 
        async () => { // Callback for confirmation
            await performDeleteAnnotation(annotationToDelete);
        }
    );
}

async function performDeleteAnnotation(annotation) {
    try {
        const response = await apiCall(`${API_BASE_URL}/annotations/${annotation.id}?image_id=${currentImage.image_id}`, {
            method: 'DELETE',
        });
        
        if (response.ok) {
            annotations = annotations.filter(a => a.id !== annotation.id);
            renderAnnotations();
            updateAnnotationStats();
            // No need to call closeAnnotationModal here, as it's handled by closeConfirmationModal
            hideError(errorMessageDiv);
        } else {
            const errorData = await response.json();
            showError(errorMessageDiv, errorData.detail || 'Failed to delete annotation.');
        }
    } catch (error) {
        showError(errorMessageDiv, 'Failed to delete annotation. Please try again.');
    }
}


function resetAnnotationModalState() {
    annotationLabelInput.disabled = false;
    document.querySelector('#annotation-input-modal .modal-header h3').textContent = 'Add Annotation';
    annotationSubmitBtn.textContent = 'Add';
    annotationSubmitBtn.classList.remove('btn-danger', 'btn-primary');
    annotationSubmitBtn.classList.add('btn-success');
    cancelAnnotationBtn.textContent = 'Cancel';

    // Remove any specific submit handlers and re-add the general one
    annotationInputForm.removeEventListener('submit', currentAnnotationSubmitHandler); 
    currentAnnotationSubmitHandler = handleAnnotationSubmit; // Restore default handler
    annotationInputForm.addEventListener('submit', currentAnnotationSubmitHandler);
    
    annotationToEdit = null;
    annotationToDelete = null;
    newAnnotationBox = null;
}

function updateAnnotationStats() {
    const total = annotations.length;
    const highConf = annotations.filter(a => a.source_type === 'detected' && typeof a.confidence === 'number' && a.confidence >= 0.7).length;
    const lowConf = annotations.filter(a => a.source_type === 'detected' && typeof a.confidence === 'number' && a.confidence < 0.7).length;
    const manual = annotations.filter(a => a.source_type === 'manual' || a.source_type === 'edited').length;
    
    document.getElementById('total-objects').textContent = total;
    document.getElementById('high-conf-objects').textContent = highConf;
    document.getElementById('low-conf-objects').textContent = lowConf;
    document.getElementById('manual-objects').textContent = manual;
}

// --- History Management ---

let currentHistoryPage = 1;
const historyLimit = 6;

async function loadHistory(page = 1) {
    const loadingDiv = document.getElementById('history-loading');
    const emptyDiv = document.getElementById('history-empty');
    const gridDiv = document.getElementById('history-grid');
    const paginationDiv = document.getElementById('history-pagination');
    
    currentHistoryPage = page;
    loadingDiv.classList.remove('hidden');
    emptyDiv.classList.add('hidden');
    gridDiv.innerHTML = '';
    paginationDiv.classList.add('hidden');
    hideError(errorMessageDiv);

    try {
        const response = await apiCall(`${API_BASE_URL}/history/?page=${page}&limit=${historyLimit}`);
        
        if (response.ok) {
            const data = await response.json();
            
            if (data.items.length === 0) {
                emptyDiv.classList.remove('hidden');
            } else {
                await renderHistoryItems(data.items); // Await for images to be drawn
                renderHistoryPagination(data.total_count, page);
            }
        } else {
            const errorData = await response.json();
            showError(errorMessageDiv, errorData.detail || 'Failed to load history.');
        }
    } catch (error) {
        showError(errorMessageDiv, 'Failed to load history. Please try again.');
    } finally {
        loadingDiv.classList.add('hidden');
    }
}

async function renderHistoryItems(items) {
    const grid = document.getElementById('history-grid');
    grid.innerHTML = ''; // Clear grid before rendering

    for (const item of items) {
        // Draw annotations on image for history display
        let annotatedImageSrc = `${API_BASE_URL}/uploads/${item.filename}`; // Default to original
        try {
            annotatedImageSrc = await drawAnnotationsOnImage(item.filename, item.annotations);
        } catch (error) {
            console.error("Error drawing annotations on history image, using original:", error);
        }

        const highConf = item.annotations.filter(a => a.source_type === 'detected' && typeof a.confidence === 'number' && a.confidence >= 0.7).length;
        const lowConf = item.annotations.filter(a => a.source_type === 'detected' && typeof a.confidence === 'number' && a.confidence < 0.7).length;
        const manual = item.annotations.filter(a => a.source_type === 'manual' || a.source_type === 'edited').length;
        
        const itemElement = document.createElement('div');
        itemElement.className = 'history-item';
        itemElement.innerHTML = `
            <div class="history-image-container">
                <img src="${annotatedImageSrc}" alt="Annotated image" class="history-image">
                <div class="history-badge">${item.annotations.length} objects</div>
            </div>
            <div class="history-content">
                <div class="history-header">
                    <h3 class="history-title">${item.filename.split('_').slice(1).join('_')}</h3>
                    <button class="history-delete" data-image-id="${item.id}">
                        <i data-lucide="trash-2"></i>
                    </button>
                </div>
                <div class="history-stats">
                    <div class="history-stat">
                        <span class="history-stat-label">High confidence:</span>
                        <span class="history-stat-value high-conf">${highConf}</span>
                    </div>
                    <div class="history-stat">
                        <span class="history-stat-label">Low confidence:</span>
                        <span class="history-stat-value low-conf">${lowConf}</span>
                    </div>
                    <div class="history-stat">
                        <span class="history-stat-label">Manual:</span>
                        <span class="history-stat-value manual">${manual}</span>
                    </div>
                </div>
            </div>
        `;
        
        // Add click handler for image to open modal
        itemElement.querySelector('.history-image').addEventListener('click', async () => {
            await showImageModal(item);
        });

        // Add click handler for delete button (using confirmDeleteHistoryImage)
        itemElement.querySelector('.history-delete').addEventListener('click', () => confirmDeleteHistoryImage(item.id));
        
        grid.appendChild(itemElement);
    }
    lucide.createIcons();
}

async function drawAnnotationsOnImage(filename, annotationsToDraw) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous"; // Essential for drawing images from other origins onto canvas
        img.src = `${API_BASE_URL}/uploads/${filename}`;
        
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');

            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;

            ctx.drawImage(img, 0, 0);

            annotationsToDraw.forEach(annotation => {
                const [x1, y1, x2, y2] = annotation.box;
                const label = annotation.label;

                let borderColor, fillColor, textColor;
                if (annotation.source_type === 'edited') { // Edited is purple
                    borderColor = '#8b5cf6'; // Purple
                    fillColor = 'rgba(139, 92, 246, 0.2)'; // Purple
                    textColor = '#ffffff';
                } else if (annotation.source_type === 'manual') { // Manual is green
                    borderColor = '#10b981'; // Green
                    fillColor = 'rgba(16, 185, 129, 0.2)';
                    textColor = '#ffffff';
                } else if (typeof annotation.confidence === 'number' && annotation.confidence >= 0.7) {
                    borderColor = '#3b82f6'; // Blue
                    fillColor = 'rgba(59, 130, 246, 0.2)';
                    textColor = '#ffffff';
                } else {
                    borderColor = '#dc2626'; // Red
                    fillColor = 'rgba(220, 38, 38, 0.2)';
                    textColor = '#ffffff';
                }

                // Draw bounding box
                ctx.strokeStyle = borderColor;
                ctx.lineWidth = 2;
                ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
                ctx.fillStyle = fillColor;
                ctx.fillRect(x1, y1, x2 - x1, y2 - y1);

                // Dynamic font size for labels in history preview
                const boxHeight = y2 - y1;
                let fontSize = Math.max(10, Math.min(boxHeight * 0.2, 16)); // Dynamic font size, min 10px, max 16px, up to 20% of box height
                let textPadding = 4; // Padding around text inside label background

                ctx.font = `${fontSize}px Inter`;
                ctx.textBaseline = 'bottom';
                const textWidth = ctx.measureText(label).width;
                const labelHeight = fontSize + (textPadding * 2); // Height of the label background

                ctx.fillStyle = borderColor; // Label background color
                ctx.fillRect(x1, y1 - labelHeight, textWidth + (textPadding * 2), labelHeight);

                ctx.fillStyle = textColor; // Label text color
                ctx.fillText(label, x1 + textPadding, y1 - textPadding);
            });

            resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = (e) => {
            console.error(`Failed to load image for history drawing: ${filename}`, e);
            reject(new Error(`Image load failed for ${filename}`));
        };
    });
}

function renderHistoryPagination(totalCount, currentPage) {
    const totalPages = Math.ceil(totalCount / historyLimit);
    if (totalPages <= 1) {
        document.getElementById('history-pagination').classList.add('hidden');
        return;
    }
    
    const pagination = document.getElementById('history-pagination');
    pagination.classList.remove('hidden');
    
    let pagesHtml = '';
    for (let i = 1; i <= totalPages; i++) {
        pagesHtml += `<button class="pagination-page ${i === currentPage ? 'active' : ''}" onclick="loadHistory(${i})">${i}</button>`;
    }

    pagination.innerHTML = `
        <button class="pagination-btn" onclick="loadHistory(${currentPage - 1})" ${currentPage === 1 ? 'disabled' : ''}>
            <i data-lucide="chevron-left"></i>
        </button>
        <div class="pagination-pages">${pagesHtml}</div>
        <button class="pagination-btn" onclick="loadHistory(${currentPage + 1})" ${currentPage === totalPages ? 'disabled' : ''}>
            <i data-lucide="chevron-right"></i>
        </button>
    `;
    lucide.createIcons();
}

// NEW: General Confirmation Modal Functions
function showConfirmationModal(title, message, confirmButtonText, onConfirmCallback) {
    confirmationModalTitle.textContent = title;
    confirmationModalMessage.textContent = message;
    confirmActionBtn.querySelector('span').textContent = confirmButtonText;
    
    // Reset button styles
    confirmActionBtn.classList.remove('btn-primary', 'btn-success', 'btn-danger', 'btn-outline');
    confirmActionBtn.classList.add('btn-danger'); // Default to danger for deletions
    
    // Store the callback function to be executed when confirmed
    currentConfirmationAction = onConfirmCallback;

    confirmationModal.classList.remove('hidden');
    lucide.createIcons(); // Ensure icon in modal is rendered
}

function closeConfirmationModal() {
    confirmationModal.classList.add('hidden');
    currentConfirmationAction = null; // Clear the callback
    annotationToDelete = null; // Clear related state
    imageToDeleteFromHistory = null; // Clear related state
    hideError(errorMessageDiv); // Clear any general errors
    setButtonLoading(confirmActionBtn, false); // Ensure button is not loading
}

function confirmDeleteHistoryImage(imageId) {
    imageToDeleteFromHistory = imageId;

    showConfirmationModal(
        'Confirm Image Deletion',
        'Delete this image and all its annotations? This cannot be undone.',
        'Delete Image',
        async () => { // Callback for confirmation
            await performDeleteHistoryImage(imageToDeleteFromHistory);
        }
    );
}

async function performDeleteHistoryImage(imageId) {
    try {
        setButtonLoading(confirmActionBtn, true); // Show loading spinner on confirm button
        const response = await apiCall(`${API_BASE_URL}/images/${imageId}`, {
            method: 'DELETE',
        });
        if (response.ok) {
            await loadHistory(currentHistoryPage);
            showSuccess(errorMessageDiv, 'Image deleted successfully!');
        } else {
            const errorData = await response.json();
            showError(errorMessageDiv, errorData.detail || 'Failed to delete image.');
        }
    } catch (error) {
        showError(errorMessageDiv, 'Failed to delete image. Please try again.');
    } finally {
        setButtonLoading(confirmActionBtn, false); // Hide loading spinner
        closeConfirmationModal(); // Always close after attempt
    }
}

async function showImageModal(item) {
    const modal = document.getElementById('image-modal');
    const title = document.getElementById('modal-title');
    const imageElementInModal = document.getElementById('modal-image'); // Renamed to avoid conflict
    const count = document.getElementById('modal-annotation-count');
    const list = document.getElementById('modal-annotation-list');
    
    title.textContent = item.filename.split('_').slice(1).join('_');
    
    // Create an offscreen canvas to draw the annotated image for the modal
    const tempCanvas = document.createElement('canvas');
    const tempCtx = tempCanvas.getContext('2d');
    const imgForDrawing = new Image();
    imgForDrawing.crossOrigin = "anonymous";
    imgForDrawing.src = `${API_BASE_URL}/uploads/${item.filename}`;

    imgForDrawing.onload = () => {
        tempCanvas.width = imgForDrawing.naturalWidth;
        tempCanvas.height = imgForDrawing.naturalHeight;
        tempCtx.drawImage(imgForDrawing, 0, 0);

        // Store the original image dimensions for later scaling
        imageElementInModal.dataset.originalWidth = imgForDrawing.naturalWidth;
        imageElementInModal.dataset.originalHeight = imgForDrawing.naturalHeight;
        
        // Draw annotations onto the temp canvas
        item.annotations.forEach(annotation => {
            const [x1, y1, x2, y2] = annotation.box;
            const label = annotation.label;

            let borderColor, fillColor, textColor;
            if (annotation.source_type === 'edited') { // Edited is purple
                borderColor = '#8b5cf6'; // Purple
                fillColor = 'rgba(139, 92, 246, 0.2)'; // Purple
                textColor = '#ffffff';
            } else if (annotation.source_type === 'manual') { // Manual is green
                borderColor = '#10b981'; // Green
                fillColor = 'rgba(16, 185, 129, 0.2)';
                textColor = '#ffffff';
            } else if (typeof annotation.confidence === 'number' && annotation.confidence >= 0.7) {
                borderColor = '#3b82f6'; // Blue
                fillColor = 'rgba(59, 130, 246, 0.2)';
                textColor = '#ffffff';
            } else {
                borderColor = '#dc2626'; // Red
                fillColor = 'rgba(220, 38, 38, 0.2)';
                textColor = '#ffffff';
            }

            // Draw bounding box
            tempCtx.strokeStyle = borderColor;
            tempCtx.lineWidth = 2;
            tempCtx.strokeRect(x1, y1, x2 - x1, y2 - y1);
            tempCtx.fillStyle = fillColor;
            tempCtx.fillRect(x1, y1, x2 - x1, y2 - y1);

            let fontSize = 14; // Fixed font size for modal labels
            let textPadding = 4;
            tempCtx.font = `${fontSize}px Inter`;
            tempCtx.textBaseline = 'bottom';
            const textWidth = tempCtx.measureText(label).width;
            const labelHeight = fontSize + (textPadding * 2);

            tempCtx.fillStyle = borderColor;
            tempCtx.fillRect(x1, y1 - labelHeight, textWidth + (textPadding * 2), labelHeight);

            tempCtx.fillStyle = textColor;
            tempCtx.fillText(label, x1 + textPadding, y1 - textPadding);
        });

        // Set the image src to the data URL of the canvas
        imageElementInModal.src = tempCanvas.toDataURL('image/png');
        imageElementInModal.onload = () => {
            // After the image with annotations is loaded, populate the list
            populateModalAnnotationList(item.annotations, imageElementInModal);
        };
    };

    imgForDrawing.onerror = () => {
        console.error(`Failed to load image for modal drawing: ${item.filename}`);
        // Fallback to original image if drawing fails
        imageElementInModal.src = `${API_BASE_URL}/uploads/${item.filename}`;
        imageElementInModal.onload = () => {
            populateModalAnnotationList(item.annotations, imageElementInModal);
        };
    };

    modal.classList.remove('hidden');
}

function populateModalAnnotationList(annotations, imageElementInModal) {
    const list = document.getElementById('modal-annotation-list');
    const count = document.getElementById('modal-annotation-count');
    list.innerHTML = '';
    count.textContent = annotations.length;

    annotations.forEach(annotation => {
        const itemElement = document.createElement('div');
        itemElement.className = `modal-annotation-item ${getAnnotationClass(annotation)}`; 
        itemElement.dataset.annotationId = annotation.id; // Store ID for linking

        itemElement.innerHTML = `
            <div class="modal-annotation-header">
                <span class="modal-annotation-label">${annotation.label}</span>
                ${annotation.source_type === 'detected' && typeof annotation.confidence === 'number' ? `<span class="modal-annotation-confidence">${Math.round(annotation.confidence * 100)}%</span>` : ''}
            </div>
            <div class="modal-annotation-type">
                ${annotation.source_type === 'detected' ? 'Auto-detected' : 
                  annotation.source_type === 'manual' ? 'Manual' : 'Edited'}
            </div>
        `;
        list.appendChild(itemElement);

        // Add click listener to highlight the box on the modal image
        itemElement.addEventListener('click', () => {
            // Remove previous highlights
            document.querySelectorAll('.modal-image-highlight-box').forEach(box => box.remove());
            document.querySelectorAll('.modal-annotation-item').forEach(item => item.classList.remove('selected'));

            // Highlight the clicked list item
            itemElement.classList.add('selected');

            // Find the annotation's bounding box coordinates
            const [x1, y1, x2, y2] = annotation.box;

            // Get the displayed image dimensions and its actual rendered position
            const imageRect = imageElementInModal.getBoundingClientRect();
            const originalWidth = parseInt(imageElementInModal.dataset.originalWidth);
            const originalHeight = parseInt(imageElementInModal.dataset.originalHeight);

            // Calculate scaling factors
            const scaleX = imageRect.width / originalWidth;
            const scaleY = imageRect.height / originalHeight;

            // Calculate the actual image position within its container due to object-fit: contain
            const modalImageContainer = document.querySelector('.modal-image-container');
            const containerRect = modalImageContainer.getBoundingClientRect();

            // Calculate the padding/offset caused by object-fit: contain
            const imageRenderedLeft = (containerRect.width - imageRect.width) / 2;
            const imageRenderedTop = (containerRect.height - imageRect.height) / 2;

            // Calculate display coordinates for the highlight box
            const displayX1 = x1 * scaleX;
            const displayY1 = y1 * scaleY;
            const displayWidth = (x2 - x1) * scaleX;
            const displayHeight = (y2 - y1) * scaleY;

            // Create and position the highlight box
            const highlightBox = document.createElement('div');
            highlightBox.className = 'modal-image-highlight-box';
            // ADJUSTED LINES: Add the offset to the calculated display coordinates
            highlightBox.style.left = `${displayX1 + imageRenderedLeft}px`;
            highlightBox.style.top = `${displayY1 + imageRenderedTop}px`;
            highlightBox.style.width = `${displayWidth}px`;
            highlightBox.style.height = `${displayHeight}px`;

            if (modalImageContainer) {
                modalImageContainer.appendChild(highlightBox);
                // Scroll the modal image container to make the highlighted box visible
                highlightBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        });
    });
}

function closeImageModal() {
    document.getElementById('image-modal').classList.add('hidden');
    // Clear any highlights when closing the modal
    document.querySelectorAll('.modal-image-highlight-box').forEach(box => box.remove());
    document.querySelectorAll('.modal-annotation-item').forEach(item => item.classList.remove('selected'));
}

// --- Profile Management ---

function loadUserProfile() {
    if (!currentUser) return;
    
    document.getElementById('profile-username').textContent = currentUser.username;
    document.getElementById('profile-email').textContent = currentUser.email || 'Not provided';
    document.getElementById('profile-fullname').textContent = currentUser.full_name || 'Not provided';
    
    const profilePic = document.getElementById('profile-pic');
    if (currentUser.profile_pic_filename) {
        // Add a timestamp or random query parameter to bust cache and force reload of new pic
        profilePic.innerHTML = `<img src="${API_BASE_URL}/profile_pics/${currentUser.profile_pic_filename}?t=${new Date().getTime()}" alt="Profile">`;
    } else {
        profilePic.innerHTML = '<i data-lucide="user"></i>';
    }
    
    // Update edit form fields
    document.getElementById('edit-username').value = currentUser.username;
    document.getElementById('edit-email').value = currentUser.email || '';
    document.getElementById('edit-fullname').value = currentUser.full_name || '';
    
    lucide.createIcons(); // Re-initialize icons
    hideError(document.getElementById('profile-message'));
    hideError(document.getElementById('profile-error'));
}

function toggleProfileEdit() {
    document.getElementById('profile-view').classList.add('hidden');
    document.getElementById('profile-edit-form').classList.remove('hidden');
    document.getElementById('edit-profile-btn').classList.add('hidden');
    hideError(document.getElementById('profile-message'));
    hideError(document.getElementById('profile-error'));
}

function cancelProfileEdit() {
    document.getElementById('profile-edit-form').classList.add('hidden');
    document.getElementById('profile-view').classList.remove('hidden');
    document.getElementById('edit-profile-btn').classList.remove('hidden');
    
    // Reset form fields to current user data
    document.getElementById('edit-email').value = currentUser.email || '';
    document.getElementById('edit-fullname').value = currentUser.full_name || '';
    hideError(document.getElementById('profile-message'));
    hideError(document.getElementById('profile-error'));
}

async function handleProfileUpdate(e) {
    e.preventDefault();
    const email = document.getElementById('edit-email').value;
    const fullName = document.getElementById('edit-fullname').value;
    const messageDiv = document.getElementById('profile-message');
    const errorDiv = document.getElementById('profile-error');
    
    hideError(messageDiv);
    hideError(errorDiv);
    
    try {
        const response = await apiCall(`${API_BASE_URL}/users/me/profile`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: email || null,
                full_name: fullName || null,
            }),
        });
        
        if (response.ok) {
            const updatedUser = await response.json();
            currentUser = updatedUser;
            loadUserProfile(); // Update UI with new data
            cancelProfileEdit(); // Hide form
            showSuccess(messageDiv, 'Profile updated successfully');
        } else {
            const errorData = await response.json();
            showError(errorDiv, errorData.detail || 'Failed to update profile');
        }
    } catch (error) {
        showError(errorDiv, 'Failed to update profile');
    }
}

function togglePasswordChange() {
    document.getElementById('password-view').classList.add('hidden');
    document.getElementById('password-change-form').classList.remove('hidden');
    document.getElementById('change-password-btn').classList.add('hidden');
    hideError(document.getElementById('profile-message'));
    hideError(document.getElementById('profile-error'));
}

function cancelPasswordChange() {
    document.getElementById('password-change-form').classList.add('hidden');
    document.getElementById('password-view').classList.remove('hidden');
    document.getElementById('change-password-btn').classList.remove('hidden');
    
    // Reset form fields
    document.getElementById('current-password').value = '';
    document.getElementById('new-password').value = '';
    document.getElementById('confirm-password').value = '';
    hideError(document.getElementById('profile-message'));
    hideError(document.getElementById('profile-error'));
}

async function handlePasswordChange(e) {
    e.preventDefault();
    const currentPassword = document.getElementById('current-password').value;
    const newPassword = document.getElementById('new-password').value;
    const confirmPassword = document.getElementById('confirm-password').value;
    const messageDiv = document.getElementById('profile-message');
    const errorDiv = document.getElementById('profile-error');
    
    hideError(messageDiv);
    hideError(errorDiv);
    
    if (newPassword !== confirmPassword) {
        showError(errorDiv, 'New passwords do not match');
        return;
    }
    
    try {
        const response = await apiCall(`${API_BASE_URL}/users/me/password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                current_password: currentPassword,
                new_password: newPassword,
            }),
        });
        
        if (response.ok) {
            cancelPasswordChange();
            showSuccess(messageDiv, 'Password changed successfully. You will need to log in again.');
            // Force logout after password change for security
            setTimeout(() => { handleLogout(); }, 2000);
        } else {
            const errorData = await response.json();
            showError(errorDiv, errorData.detail || 'Failed to change password');
        }
    } catch (error) {
        showError(errorDiv, 'Failed to change password');
    }
}

async function handleProfilePicUpload(e) {
    e.preventDefault();
    const file = e.target.files[0];
    if (!file) return;
    
    const messageDiv = document.getElementById('profile-message');
    const errorDiv = document.getElementById('profile-error');
    
    hideError(messageDiv);
    hideError(errorDiv);
    
    try {
        const formData = new FormData();
        formData.append('file', file);
        
        const response = await apiCall(`${API_BASE_URL}/users/me/profile-pic`, {
            method: 'POST',
            body: formData,
        });
        
        if (response.ok) {
            const updatedUser = await response.json();
            currentUser = updatedUser;
            loadUserProfile(); // This will update the profile picture on the Profile tab
            showSuccess(messageDiv, 'Profile picture updated successfully');
        } else {
            const errorData = await response.json();
            showError(errorDiv, errorData.detail || 'Failed to upload profile picture');
        }
    } catch (error) {
        showError(errorDiv, 'Failed to upload profile picture');
    }
    e.target.value = ''; // Clear file input value
}

// --- Utility Functions ---

function setButtonLoading(button, loading) {
    const span = button.querySelector('span');
    const spinner = button.querySelector('.btn-spinner');
    
    if (loading) {
        if (span) span.classList.add('hidden'); // Check if span exists
        if (spinner) spinner.classList.remove('hidden'); // Check if spinner exists
        button.disabled = true;
    } else {
        if (spinner) spinner.classList.add('hidden'); // Check if spinner exists
        if (span) span.classList.remove('hidden'); // Check if span exists
        button.disabled = false;
    }
}

function showError(element, message) {
    element.textContent = message;
    element.classList.remove('hidden');
    // For the main error container, ensure its parent is visible too
    if (element === errorMessageDiv) {
        errorContainer.classList.remove('hidden');
    }
}

function hideError(element) {
    element.classList.add('hidden');
    // For the main error container, ensure its parent is hidden too
    if (element === errorMessageDiv) {
        errorContainer.classList.add('hidden');
    }
}

function showSuccess(element, message) {
    element.textContent = message;
    element.classList.remove('hidden');
}

// Window resize handler for annotation canvas
window.addEventListener('resize', () => {
    if (currentImage && annotations.length > 0) {
        // Debounce or throttle this if performance becomes an issue
        setTimeout(renderAnnotations, 100);
    }
});