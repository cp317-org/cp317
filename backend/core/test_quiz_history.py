import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from .models import Note, Quiz, QuizAttempt
from .test_study import question


class QuizHistoryTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_user(username="student")
        cls.other = get_user_model().objects.create_user(username="classmate")
        note = Note.objects.create(owner=cls.owner, title="Biology", content="Review")
        cls.quiz = Quiz.objects.create(note=note, title="Practice", questions=[
            question(id="first", answer_index=0), question(id="second", answer_index=1),
        ])
        cls.url = f"/api/quizzes/{cls.quiz.pk}/attempts/"

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.owner)
        self.answers = {"first": 0, "second": 0}

    def submit(self, answers, **fields):
        return self.client.post(self.url, {"request_id": str(uuid.uuid4()), "answers": answers, **fields}, format="json")

    def test_full_attempt_and_missed_question_retry_survive_reopening_quiz(self):
        self.assertEqual(self.client.get(self.url).json(), [])
        result = self.submit(self.answers, correct_count=20, missed_question_ids=[])
        self.assertEqual(result.status_code, 201, result.data)
        full = result.json()
        self.assertEqual(full["answers"], self.answers)
        self.assertEqual((full["correct_count"], full["total_count"]), (1, 2))
        self.assertEqual(full["missed_question_ids"], ["second"])
        self.assertIsNone(full["source_attempt_id"])
        retry = self.submit({"second": 1}, source_attempt_id=full["id"]).json()
        self.assertEqual((retry["correct_count"], retry["total_count"]), (1, 1))
        self.assertEqual(retry["missed_question_ids"], [])
        self.assertEqual(retry["source_attempt_id"], full["id"])
        fresh_client = APIClient()
        fresh_client.force_authenticate(self.owner)
        self.assertEqual(fresh_client.get(self.url).json(), [retry, full])
        self.assertEqual(self.submit({"second": 1}, source_attempt_id=retry["id"]).status_code, 400)

    def test_replayed_request_returns_original_and_conflicting_answers_are_rejected(self):
        key = str(uuid.uuid4())
        first = self.submit(self.answers, request_id=key)
        replay = self.submit(dict(reversed(self.answers.items())), request_id=key)
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(replay.json(), first.json())
        changed = self.submit({"first": 1, "second": 1}, request_id=key)
        self.assertEqual(changed.status_code, 409)
        self.assertEqual(QuizAttempt.objects.count(), 1)

    def test_only_complete_in_scope_answers_are_accepted(self):
        for answers in ({}, {"second": 0}, {"unexpected": 1, **self.answers}, {"first": -1, "second": 0},
                        {"first": 2, "second": 0}, {"first": "0", "second": 0}, {"first": False, "second": 0}):
            with self.subTest(answers=answers):
                self.assertEqual(self.submit(answers).status_code, 400)
        previous = self.submit(self.answers).json()
        for answers in (self.answers, {"first": 0}, {}):
            self.assertEqual(self.submit(answers, source_attempt_id=previous["id"]).status_code, 400)
        self.assertEqual(QuizAttempt.objects.count(), 1)

    def test_history_and_retries_are_private_to_the_owned_quiz(self):
        previous = self.submit(self.answers).json()
        second_quiz = Quiz.objects.create(note=self.quiz.note, title="Another quiz", questions=self.quiz.questions)
        other_url = f"/api/quizzes/{second_quiz.pk}/attempts/"
        foreign_source = {"request_id": str(uuid.uuid4()), "answers": {"second": 1}, "source_attempt_id": previous["id"]}
        self.assertEqual(self.client.post(other_url, foreign_source, format="json").status_code, 404)
        self.assertEqual(self.client.get(other_url).json(), [])
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(self.url).status_code, 404)
        self.assertEqual(self.submit(self.answers).status_code, 404)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.assertEqual(self.submit(self.answers).status_code, 403)
        self.assertEqual(QuizAttempt.objects.count(), 1)
