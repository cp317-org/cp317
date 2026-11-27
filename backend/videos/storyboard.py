import re


def build_storyboard(title, content):
    """Keep a bounded, extractive snapshot of the saved note for the local preview."""
    scenes = []
    heading = title
    for line in content.splitlines():
        text = line.strip()
        if not text:
            continue
        match = re.match(r"^#{1,6}\s+(.+)$", text)
        if match:
            heading = match.group(1)[:200]
            continue
        text = re.sub(r"^(?:[-*+]\s+|\d+\.\s+)", "", text)
        scenes.append({"title": heading, "text": text[:500]})
        if len(scenes) == 4:
            break
    return scenes or [{"title": title, "text": heading}]
