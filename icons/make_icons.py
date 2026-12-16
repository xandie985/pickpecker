# Builds the PickPecker icons from the pixel-art source. Run from the project root: python icons/make_icons.py
from PIL import Image, ImageDraw

CREAM = (255, 248, 231)
src = Image.open('icons/pickpecker-source.webp').convert('RGB')
CREAM = src.getpixel((20, 20))
K = src.width / 1932  # coordinates below were measured on a 1932 px view


def tile(box, pad):
    """Crop `box`, centre it on a rounded cream square with `pad` (fraction) margin."""
    art = src.crop(tuple(round(v * K) for v in box))
    side = round(max(art.size) / (1 - 2 * pad))
    sq = Image.new('RGB', (side, side), CREAM)
    sq.paste(art, ((side - art.width) // 2, (side - art.height) // 2))
    out = sq.resize((1024, 1024), Image.LANCZOS).convert('RGBA')
    mask = Image.new('L', (1024, 1024), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, 1023, 1023], radius=200, fill=255)
    out.putalpha(mask)
    return out


full = tile((362, 241, 1610, 1691), 0.07)    # whole bird and trunk
# head variation: erase the bits of trunk around the beak first
d = ImageDraw.Draw(src)
for box in ((1270, 281, 1400, 645), (1290, 775, 1400, 890)):
    d.rectangle([round(v * K) for v in box], fill=CREAM)
head = tile((523, 281, 1377, 886), 0.04)     # variation: head and beak, for small sizes
for n, im in ((128, full), (48, full), (32, head), (16, head)):
    im.resize((n, n), Image.LANCZOS).save(f'icons/icon{n}.png')
