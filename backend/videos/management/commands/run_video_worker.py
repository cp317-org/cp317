import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections, OperationalError

from videos.worker import advance_one


class Command(BaseCommand):
    help = "Process local preview jobs and submit or poll jobs configured for JSON2Video."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="Advance at most one eligible job and exit.")

    def handle(self, *args, **options):
        if options["once"]:
            advance_one()
            return
        while True:
            close_old_connections()
            try:
                if not advance_one():
                    time.sleep(1)
            except OperationalError:
                self.stderr.write("Video worker could not reach the database. Retrying in five seconds.")
                time.sleep(5)
