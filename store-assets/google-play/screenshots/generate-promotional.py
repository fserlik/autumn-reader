from pathlib import Path
import json
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
LOCALES = ("es-419", "en-US", "it-IT", "fr-FR")
W, H = 1080, 1920
CREAM = "#F4EEE3"
BURGUNDY = "#800020"
INK = "#302521"
ORANGE = "#CC5500"
LINE = "#D8C9B8"
CAPTURE_W, CAPTURE_Y = 720, 260


def font(path: Path, size: int):
    return ImageFont.truetype(str(path), size=size)


def wrap_title(draw, text, face, max_width):
    words = text.split()
    lines, line = [], ""
    for word in words:
        candidate = f"{line} {word}".strip()
        if line and draw.textlength(candidate, font=face) > max_width:
            lines.append(line)
            line = word
        else:
            line = candidate
    if line:
        lines.append(line)
    return lines


def main():
    copy = json.loads((ROOT / "promotional-copy.json").read_text(encoding="utf-8-sig"))
    serif = Path("C:/Windows/Fonts/georgia.ttf")
    sans = Path("C:/Windows/Fonts/segoeui.ttf")
    if not serif.exists(): serif = Path("C:/Windows/Fonts/georgiab.ttf")
    if not sans.exists(): sans = Path("C:/Windows/Fonts/arial.ttf")
    for locale in LOCALES:
        for filename in ("01-library.png", "02-reader.png"):
            translations = copy[filename]
            source = ROOT / locale / "original" / filename
            output = ROOT / locale / "promotional" / filename
            if not source.is_file():
                raise FileNotFoundError(source)
            image = Image.open(source).convert("RGB")
            if image.size != (720, 1600):
                raise ValueError(f"Expected native capture 720×1600: {source} ({image.size})")
            canvas = Image.new("RGB", (W, H), CREAM)
            draw = ImageDraw.Draw(canvas)
            brand_face = font(sans, 22)
            draw.text((W // 2, 35), "AUTUMN READER", font=brand_face, fill=BURGUNDY, anchor="ma", stroke_width=0)
            title_face = font(serif, 54)
            lines = wrap_title(draw, translations[locale], title_face, 936)
            while (len(lines) > 2 or any(draw.textlength(line, font=title_face) > 936 for line in lines)) and title_face.size > 42:
                title_face = font(serif, title_face.size - 2)
                lines = wrap_title(draw, translations[locale], title_face, 936)
            if len(lines) > 2:
                raise ValueError(f"Title does not fit in two lines: {locale}/{filename}")
            line_height = title_face.size + 10
            block_height = len(lines) * line_height
            y = 76 + max(0, (130 - block_height) // 2)
            for line in lines:
                draw.text((W // 2, y), line, font=title_face, fill=INK, anchor="ma")
                y += line_height
            draw.rounded_rectangle((508, 218, 572, 222), radius=2, fill=ORANGE)
            x = (W - CAPTURE_W) // 2
            canvas.paste(image, (x, CAPTURE_Y))
            draw.rectangle((x, CAPTURE_Y, x + CAPTURE_W - 1, CAPTURE_Y + 1599), outline=LINE, width=2)
            canvas.save(output, format="PNG", optimize=True)
            print(f"{output.relative_to(ROOT)} {canvas.size}")


if __name__ == "__main__":
    main()
