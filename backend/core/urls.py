from django.urls import path, include

from . import auth_views, views

urlpatterns = [
    path("health/", views.health, name="health"),
    path("auth/csrf/", auth_views.csrf, name="csrf"),
    path("auth/login/", auth_views.sign_in, name="login"),
    path("auth/register/", auth_views.sign_up, name="register"),
    path("auth/me/", auth_views.me, name="me"),
    path("auth/logout/", auth_views.sign_out, name="logout"),
    path("notes/", views.NoteListCreateView.as_view(), name="notes"),
    path("notes/<uuid:pk>/", views.NoteUpdateView.as_view(), name="note-detail"),
    path("notes/<uuid:pk>/chat/", views.NoteChatView.as_view(), name="note-chat"),
    path("notes/<uuid:pk>/quiz/", views.GenerateQuizView.as_view(), name="note-quiz"),
    path("quizzes/", views.QuizListCreateView.as_view(), name="quizzes"),

    #path("api-key/", views.QuizListCreateView.as_view(), name="api-key"),
    path("forums/", include("forums.urls")), # this adds all the urls from forums/urls.py

    path("keys/", views.UserAPIListCreateView.as_view(), name="key-list"),
    path("keys/<uuid:pk>/", views.UserAPIDeleteView.as_view(), name="key-delete"),
]
