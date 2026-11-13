import uuid
from unittest.mock import patch

from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from .models import Comment, Forum, Group, GroupMembership
from .views import GroupDetailView


class GroupApiTests(APITestCase):
    groups_url = "/api/forums/groups/"
    posts_url = "/api/forums/posts/"

    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.owner = User.objects.create_user(username="owner")
        cls.member = User.objects.create_user(username="member")
        cls.other = User.objects.create_user(username="other")
        cls.staff = User.objects.create_user(username="staff", is_staff=True)
        cls.public = Group.objects.create(name="Public", owner=cls.owner)
        cls.private = Group.objects.create(name="Private", owner=cls.owner, visibility="private")
        for group in (cls.public, cls.private):
            GroupMembership.objects.create(group=group, user=cls.owner, role="owner")
        cls.public_post = Forum.objects.create(group=cls.public, owner=cls.owner, title="Public post", content="Visible")
        cls.private_post = Forum.objects.create(group=cls.private, owner=cls.owner, title="Private post", content="Members only")

    def setUp(self):
        self.client.force_authenticate(self.owner)

    def group_url(self, group):
        return f"{self.groups_url}{group.pk}/"

    def test_create_assigns_owner_membership_and_persists_metadata(self):
        response = self.client.post(self.groups_url, {
            "name": "Networks", "description": "Study together", "tags": ["cp317", "networking"],
            "visibility": "private", "owner": self.other.pk, "role": "moderator",
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        group = Group.objects.get(pk=response.data["id"])
        self.assertEqual(group.owner, self.owner)
        self.assertEqual(group.memberships.get().role, "owner")
        self.assertEqual(group.memberships.get().user, self.owner)
        reloaded = self.client.get(self.group_url(group)).data
        self.assertEqual(reloaded["tags"], ["cp317", "networking"])
        self.assertEqual(reloaded["visibility"], "private")
        self.assertTrue(reloaded["joined"])
        self.assertEqual(reloaded["role"], "owner")
        self.assertEqual(reloaded["member_count"], 1)

    def test_invalid_group_does_not_create_group_or_membership(self):
        for fields in ({"name": " "}, {"name": "Public"}, {"name": "New", "tags": "one"},
                       {"name": "New", "tags": ["x" * 51]}, {"name": "New", "visibility": "secret"}):
            self.assertEqual(self.client.post(self.groups_url, fields, format="json").status_code, 400)
        self.assertEqual(Group.objects.count(), 2)
        self.assertEqual(GroupMembership.objects.count(), 2)

    def test_private_groups_posts_and_comments_are_hidden_from_nonmembers(self):
        self.client.force_authenticate(self.other)
        self.assertEqual([group["name"] for group in self.client.get(self.groups_url).data], ["Public"])
        private_url = self.group_url(self.private)
        for suffix in ("", "members/"):
            self.assertEqual(self.client.get(private_url + suffix).status_code, 404)
        self.assertEqual(self.client.post(private_url + "membership/", {}, format="json").status_code, 404)
        self.assertEqual(self.client.get(self.posts_url, {"group": self.private.pk}).status_code, 404)
        posts = self.client.get(self.posts_url).data
        self.assertEqual([post["title"] for post in posts], ["Public post"])
        comments_url = f"{self.posts_url}{self.private_post.pk}/comments/"
        self.assertEqual(self.client.get(comments_url).status_code, 404)
        self.assertEqual(self.client.post(comments_url, {"content": "Guess"}, format="json").status_code, 404)

    def test_public_group_requires_membership_for_posts_and_replies(self):
        self.client.force_authenticate(self.member)
        payload = {"title": "New", "content": "Post", "group": str(self.public.pk)}
        self.assertEqual(self.client.post(self.posts_url, payload, format="json").status_code, 400)
        comments_url = f"{self.posts_url}{self.public_post.pk}/comments/"
        self.assertEqual(self.client.get(comments_url).status_code, 200)
        self.assertEqual(self.client.post(comments_url, {"content": "Reply"}, format="json").status_code, 403)
        membership_url = self.group_url(self.public) + "membership/"
        joined = self.client.post(membership_url, {"role": "owner", "user": self.other.pk}, format="json")
        self.assertEqual(joined.status_code, 201)
        self.assertEqual(joined.data["role"], "member")
        self.assertEqual(joined.data["member_count"], 2)
        self.assertEqual(self.client.post(membership_url, {}, format="json").status_code, 200)
        post = self.client.post(self.posts_url, payload, format="json")
        self.assertEqual(post.status_code, 201, post.data)
        self.assertEqual(str(post.data["group"]), str(self.public.pk))
        self.assertEqual(post.data["group_name"], self.public.name)
        self.assertEqual(self.client.post(comments_url, {"content": "Reply"}, format="json").status_code, 201)
        self.assertEqual(self.client.delete(membership_url).status_code, 204)
        self.assertEqual(self.client.post(self.posts_url, payload, format="json").status_code, 400)
        self.assertEqual(self.client.get(self.group_url(self.public)).data["role"], None)

    def test_owner_adds_private_members_and_only_owner_controls_roles(self):
        members_url = self.group_url(self.private) + "members/"
        added = self.client.post(members_url, {"username": "member"}, format="json")
        self.assertEqual(added.status_code, 201, added.data)
        membership_url = f"{members_url}{added.data['id']}/"
        self.assertEqual(self.client.post(members_url, {"username": "member"}, format="json").status_code, 400)
        self.assertEqual(self.client.post(members_url, {"username": "missing"}, format="json").status_code, 400)
        self.assertEqual(self.client.post(members_url, {"username": "other", "role": "owner"}, format="json").status_code, 400)
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.get(self.group_url(self.private)).data["role"], "member")
        listed = next(group for group in self.client.get(self.groups_url).data if group["id"] == str(self.private.pk))
        self.assertEqual(listed["member_count"], 2)
        self.assertEqual(self.client.get(members_url).status_code, 200)
        self.assertEqual(self.client.patch(membership_url, {"role": "moderator"}, format="json").status_code, 403)
        self.assertEqual(self.client.post(members_url, {"username": "other"}, format="json").status_code, 403)
        self.client.force_authenticate(self.owner)
        promoted = self.client.patch(membership_url, {"role": "moderator"}, format="json")
        self.assertEqual(promoted.data["role"], "moderator")
        self.assertEqual(self.client.delete(membership_url).status_code, 204)
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.get(self.group_url(self.private)).status_code, 404)

    def test_owner_membership_cannot_be_removed_or_demoted(self):
        group_url = self.group_url(self.public)
        owner_membership = self.public.memberships.get(user=self.owner)
        member_url = f"{group_url}members/{owner_membership.pk}/"
        self.assertEqual(self.client.delete(group_url + "membership/").status_code, 400)
        self.assertEqual(self.client.delete(member_url).status_code, 400)
        self.assertEqual(self.client.patch(member_url, {"role": "member"}, format="json").status_code, 400)
        self.assertEqual(self.public.memberships.get(user=self.owner).role, "owner")

    def test_only_owner_can_change_group_details_and_visibility(self):
        url = self.group_url(self.public)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.patch(url, {"visibility": "private"}, format="json").status_code, 403)
        self.client.force_authenticate(self.owner)
        changed = self.client.patch(url, {"visibility": "private", "description": "Now private"}, format="json")
        self.assertEqual(changed.status_code, 200)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.get(self.posts_url).data, [])

    def test_stale_owner_cannot_overwrite_a_changed_owner(self):
        perform_update = GroupDetailView.perform_update

        def owner_changed(view, serializer):
            Group.objects.filter(pk=self.public.pk).update(owner=self.other)
            return perform_update(view, serializer)

        with patch.object(GroupDetailView, "perform_update", autospec=True, side_effect=owner_changed):
            response = self.client.patch(self.group_url(self.public), {"description": "Stale edit"}, format="json")
        self.assertEqual(response.status_code, 403)
        self.public.refresh_from_db()
        self.assertEqual(self.public.owner, self.other)
        self.assertNotEqual(self.public.description, "Stale edit")

    def test_group_filter_and_anonymous_access_are_validated(self):
        self.assertEqual(self.client.get(self.posts_url, {"group": "invalid"}).status_code, 400)
        self.assertEqual(self.client.get(self.posts_url, {"group": uuid.uuid4()}).status_code, 404)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.groups_url).status_code, 403)
        self.assertEqual(self.client.post(self.groups_url, {"name": "Anonymous"}, format="json").status_code, 403)

    def test_capabilities_distinguish_membership_from_staff_access(self):
        self.client.force_authenticate(self.other)
        public = self.client.get(self.group_url(self.public)).data
        self.assertFalse(public["joined"])
        self.assertFalse(public["can_post"])
        self.assertFalse(public["can_view_members"])
        self.client.force_authenticate(self.staff)
        private = self.client.get(self.group_url(self.private)).data
        self.assertFalse(private["joined"])
        self.assertIsNone(private["role"])
        self.assertTrue(private["can_post"])
        self.assertTrue(private["can_view_members"])
        self.assertEqual(self.client.get(self.group_url(self.private) + "members/").status_code, 200)

    def test_invalid_post_group_is_rejected_instead_of_published_globally(self):
        count = Forum.objects.count()
        for group in ("invalid", str(uuid.uuid4())):
            response = self.client.post(self.posts_url, {"title": "Private draft", "content": "Body", "group": group}, format="json")
            self.assertEqual(response.status_code, 400)
        self.assertEqual(Forum.objects.count(), count)


class ReplyApiTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(username="author")
        cls.post = Forum.objects.create(owner=cls.user, title="Post", content="Body")
        cls.parent = Comment.objects.create(forum=cls.post, owner=cls.user, content="First")
        other_post = Forum.objects.create(owner=cls.user, title="Other", content="Body")
        cls.foreign = Comment.objects.create(forum=other_post, owner=cls.user, content="Other discussion")
        cls.removed = Comment.objects.create(forum=cls.post, owner=cls.user, content="Removed", is_removed=True)

    def setUp(self):
        self.client.force_authenticate(self.user)
        self.url = f"/api/forums/posts/{self.post.pk}/comments/"

    def test_nested_reply_persists_parent_and_is_returned_after_reload(self):
        response = self.client.post(self.url, {"content": "Second", "parent": str(self.parent.pk)}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        nested = self.client.post(self.url, {"content": "Third", "parent": str(response.data["id"])}, format="json")
        self.assertEqual(nested.status_code, 201)
        reloaded = self.client.get(self.url).data
        self.assertEqual([str(comment["parent"]) if comment["parent"] else None for comment in reloaded],
                         [None, str(self.parent.pk), str(response.data["id"])])

    def test_rejects_unknown_removed_or_cross_post_parent_and_oversized_body(self):
        initial = Comment.objects.count()
        for parent in (uuid.uuid4(), self.foreign.pk, self.removed.pk):
            response = self.client.post(self.url, {"content": "Reply", "parent": str(parent)}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
        for content in (" ", "x" * 10001):
            self.assertEqual(self.client.post(self.url, {"content": content}, format="json").status_code, 400)
        self.assertEqual(Comment.objects.count(), initial)
