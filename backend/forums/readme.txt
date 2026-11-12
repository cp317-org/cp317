## Forums App (`backend/forums/`)

I have separated the forums functionality into its own isolated app to keep `core` from becoming a massive file and to prevent merge conflicts. 

**This folder is purely for organization.** The frontend still talks to a single unified API (e.g., `/api/forums/`).

### How to add features
When building out the forums, put your new Python modules in this folder:
*   `backend/forums/models.py` (Database tables for threads, posts, etc.)
*   `backend/forums/serializers.py` (Data validation for the API)
*   `backend/forums/views.py` (The logic for handling requests)

### How Routing Works
Even though `forums` is a sibling to `core`, you do not need to touch the root project `urls.py` anymore. 

`core/urls.py` acts as the master router and includes this app using:
```python
path("forums/", include("forums.urls")),

We should also consider at some point refactoring / re-evaluating what we should keep in backend/core

# FORUMS APP DOCUMENTATION

We have separated the forums functionality into an isolated app. 
This folder is purely for organization. The frontend still talks to a single unified API.

--------------------------------------------------------------------------------
1. REQUIRED FILE STRUCTURE (Inside backend/forums/)
--------------------------------------------------------------------------------

backend/
├── config/                      <-- Project settings
│   └── settings.py              <-- [MODIFIED]
│
├── core/                        <-- Main API router
│   └── urls.py                  <-- [MODIFIED]
│
└── forums/                      <-- NEW APP FOLDER
    ├── __init__.py              (Empty file)
    ├── admin.py                 (Register models for admin panel)
    ├── apps.py                  (App configuration)
    ├── models.py                <-- [ADD YOUR DATABASE TABLES HERE]
    ├── serializers.py           <-- [ADD YOUR DATA VALIDATION HERE]
    ├── views.py                 <-- [ADD YOUR REQUEST LOGIC HERE]
    └── urls.py                  <-- [ADD YOUR FORUM ROUTES HERE]


--------------------------------------------------------------------------------
2. MODIFIED FILES IN CONFIG AND CORE
--------------------------------------------------------------------------------

To make the forums app work, exactly TWO existing files were modified.

--- FILE 1: backend/config/settings.py ---
We must tell Django the app exists by adding it to INSTALLED_APPS.

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    # ... other apps ...
    'rest_framework',
    
    # Local Apps
    'core',
    'forums',  <--- ADDED THIS LINE
]


--- FILE 2: backend/core/urls.py ---
We must route traffic from the main API to the forums app.

from django.urls import path, include <--- slightly different import
from . import auth_views, views

urlpatterns = [
    # Existing Auth Routes
    
    # Existing Core Routes
    
    # NEW FORUMS ROUTE
    # This catches any request starting with /api/forums/ 
    # and passes it to forums/urls.py
    path("forums/", include("forums.urls")),  <--- ADDED THIS LINE
]


Run tests using:
docker compose exec backend python manage.py test forums