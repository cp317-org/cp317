from django.urls import path, include

from . import auth_views, chatgpt_oauth, local_study, views

urlpatterns = [
    path("health/", views.health, name="health"),
    path("auth/csrf/", auth_views.csrf, name="csrf"),
    path("auth/login/", auth_views.sign_in, name="login"),
    path("auth/register/", auth_views.sign_up, name="register"),
    path("auth/me/", auth_views.me, name="me"),
    path("auth/logout/", auth_views.sign_out, name="logout"),
    path("chatgpt/config/", chatgpt_oauth.config),
    path("chatgpt/connect/", chatgpt_oauth.connect),
    path("chatgpt/pair/", chatgpt_oauth.pair),
    path("chatgpt/cancel/", chatgpt_oauth.cancel),
    path("chatgpt/exchange/", chatgpt_oauth.exchange),
    path("chatgpt/local/study/", local_study.study),
    path("notes/", views.NoteListCreateView.as_view(), name="notes"),
    path("notes/<uuid:pk>/", views.NoteUpdateView.as_view(), name="note-detail"),
    path("notes/<uuid:pk>/chat/", views.NoteChatView.as_view(), name="note-chat"),
    path("notes/<uuid:pk>/quiz/", views.GenerateQuizView.as_view(), name="note-quiz"),
    path("quizzes/", views.QuizListCreateView.as_view(), name="quizzes"),

    path("forums/", include("forums.urls")),
    path("resources/", include("resources.urls")),
    path("keys/", views.UserAPIListCreateView.as_view(), name="key-list"),
    path("keys/<uuid:pk>/", views.UserAPIDeleteView.as_view(), name="key-delete"),
]
