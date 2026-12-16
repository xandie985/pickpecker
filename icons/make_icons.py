# Draws the PickPecker woodpecker head. Run from the project root: python icons/make_icons.py
from PIL import Image, ImageDraw

S = 1024
CREAM, DARK, RED, ORANGE, WHITE = '#fff1c2', '#1e1e1e', '#e10500', '#ff8205', '#ffffff'

img = Image.new('RGBA', (S, S))
d = ImageDraw.Draw(img)
d.rounded_rectangle([0, 0, S - 1, S - 1], radius=220, fill=CREAM)

def P(pts, fill):
    d.polygon(pts, fill=fill)

P([(190, 1023), (250, 640), (560, 600), (660, 1023)], DARK)            # neck
d.ellipse([190, 230, 690, 730], fill=DARK)                             # head
P([(230, 380), (90, 80), (330, 190), (380, 40), (500, 180), (640, 120), (650, 330)], RED)  # crest
d.chord([200, 230, 690, 650], 180, 360, fill=RED)                      # cap
P([(640, 390), (990, 530), (645, 565)], ORANGE)                        # beak
P([(205, 520), (665, 520), (650, 610), (420, 640), (300, 900), (235, 900), (290, 610)], WHITE)  # stripe
d.ellipse([455, 385, 585, 515], fill=WHITE)                            # eye
d.ellipse([500, 420, 570, 490], fill=DARK)

for n in (16, 32, 48, 128):
    img.resize((n, n), Image.LANCZOS).save(f'icons/icon{n}.png')
