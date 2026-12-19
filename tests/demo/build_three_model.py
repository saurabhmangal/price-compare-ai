# Builds docs/price-compare-ai-v2.2-three-model-test.mp4 from screenshots taken during the 19 Dec run. Kept for reference:
# Builds the 19 Dec video (Gemini 4 Hydrogen run) from screenshots taken during that run. Screenshot paths point at the recording session.
import os, subprocess
from PIL import Image, ImageDraw, ImageFont, ImageFilter
W, H, BAR = 1920, 1080, 72
D = '/tmp/claude-tool-results/0797efa9-f04b-572d-9768-5be0ca367e69/'
def src(ms): return D + [f for f in os.listdir(D) if f.startswith('mcp-remote-devices-blob-' + str(ms))][0]
F = '/usr/share/fonts/opentype/inter/'
def font(w, s): return ImageFont.truetype(F + {'b': 'Inter-Bold.otf', 's': 'Inter-SemiBold.otf', 'r': 'Inter-Regular.otf', 'm': 'Inter-Medium.otf'}[w], s)
INK, MUTED, PURPLE, BG, DARK, GREEN, RED = (17, 24, 39), (100, 110, 125), (109, 40, 217), (247, 246, 251), (20, 18, 32), (6, 118, 71), (185, 28, 28)
TAG = 'Real run · my Chrome · 19 Dec 2026'
os.makedirs('comp', exist_ok=True); os.makedirs('scenes', exist_ok=True)

def pill(d, xr, y, text, bg=(220, 252, 231), fg=GREEN):
    f = font('s', 22); w = d.textlength(text, font=f)
    d.rounded_rectangle([xr - w - 36, y, xr, y + 40], 20, fill=bg); d.text((xr - w - 18, y + 7), text, font=f, fill=fg)

def framed(ms, step, title, sub, crop=None, patches=(), blur=(), out=None):
    im = Image.open(src(ms)).convert('RGB')
    for box in blur:
        im.paste(im.crop(box).filter(ImageFilter.GaussianBlur(7)), box[:2])
    d0 = ImageDraw.Draw(im)
    for box, text in patches:
        d0.rectangle(box, fill=(255, 247, 237), outline=(251, 191, 36))
        d0.multiline_text(((box[0] + box[2]) // 2, (box[1] + box[3]) // 2), text, font=font('s', 11 if '\n' in text else 13), fill=(146, 64, 14), anchor='mm', align='center', spacing=2)
    im = im.crop(crop if crop else (0, 78, im.width, im.height))
    c = Image.new('RGB', (W, H), (243, 244, 247) if crop else DARK)
    ImageDraw.Draw(c).rectangle([0, 0, W, BAR], fill=DARK)
    scale = min(W / im.width, (H - BAR) / im.height)
    page = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    c.paste(page, ((W - page.width) // 2, BAR + (H - BAR - page.height) // 2))
    d = ImageDraw.Draw(c)
    d.rounded_rectangle([28, 18, 68, 54], 8, fill=PURPLE); d.text((48, 36), str(step), font=font('b', 22), fill='white', anchor='mm')
    d.text((86, 15), title, font=font('s', 26), fill='white'); d.text((86, 46), sub, font=font('r', 18), fill=(190, 186, 210))
    pill(d, W - 28, 16, TAG)
    c.save(out, quality=93); return out

def still(img, secs, out, fade_in=True):
    tmp = out.replace('.mp4', '.part.mp4')
    vf = f'format=yuv420p,loop=-1:1,trim=duration={secs}' + (',fade=t=in:st=0:d=0.35' if fade_in else '') + f',fade=t=out:st={secs - 0.35}:d=0.35'
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', '30', '-i', img, '-vf', vf, '-c:v', 'libx264', '-crf', '18',
                    '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30', tmp], check=True)
    os.replace(tmp, out)

def card(lines, out, top=300, tag=True):
    c = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(c); y = top
    for kind, text in lines:
        f = {'h': font('b', 66), 's': font('m', 34), 'p': font('r', 28), 'k': font('s', 30), 'r': font('s', 30)}[kind]
        col = {'h': INK, 's': PURPLE, 'p': MUTED, 'k': INK, 'r': RED}[kind]
        d.text((W // 2, y), text, font=f, fill=col, anchor='ma'); y += {'h': 100, 's': 62, 'p': 46, 'k': 54, 'r': 54}[kind]
    if tag: pill(d, W // 2 + 250, top - 110, TAG)
    c.save(out, quality=94); return out

n = 0
def add(img, secs, fade=True):
    global n; still(img, secs, f'scenes/{n:02d}.mp4', fade); n += 1

HAIKU_CARD = ((364, 424, 519, 506), "labelled 'haiku':\nactually ran on\nHydrogen, not counted")
add(card([('h', 'Good model vs a different model'), ('s', 'Price Compare AI v2.2 · LLM pick · schema-checked JSON replies'),
          ('p', 'Haiku and Sonnet were run on 18 Dec. This video adds Gemini 4 Hydrogen, run on 19 Dec on my own Gemini API key.'),
          ('p', 'Same 5 products, live Flipkart, Myntra, Meesho and Ajio. Every reply is checked against the JSON Schema; one retry with the error.')], 'comp/t.jpg'), 6)
add(framed(1797642545082, 1, 'Hydrogen, first try: the request goes out and nothing comes back',
           'The four sites are read in 19 s, 95 listings sent to gemini-4-hydrogen; the Live reply box stays empty (57 s in)', blur=[(8, 615, 130, 640)], out='comp/a.jpg'), 6)
add(framed(1797642645609, 1, 'Still silent after 2 min 38 s',
           'No text, no tokens, no error. A model that does not answer is a failure too', out='comp/b.jpg'), 5)
add(framed(1797642349507, 2, 'Test run: Hydrogen\u2019s first two searches both failed',
           'Sparx sandals: Error after 2 min 29 s · Aurelia kurta: stopped at 2 min 3 s · no answer, so no JSON to validate',
           crop=(200, 395, 1010, 610), patches=[((224, 466, 982, 497), "row labelled 'haiku': ran on Hydrogen too, not counted"),
                                              ((224, 549, 982, 592), "row labelled 'haiku': ran on Hydrogen too, not counted")], out='comp/c.jpg'), 7)
add(framed(1797642999442, 3, 'Why: the free tier of my Gemini key', 'Google AI Studio, project EAG4: Gemini 4 Hydrogen had used 16 of 20 requests for the day (free tier)',
           blur=[(8, 615, 130, 640)], out='comp/d.jpg'), 6)
add(framed(1797643217631, 3, 'After paying, the limit is gone', 'Same project is now Tier 1: 1,000 requests a minute and 10,000 a day for Hydrogen',
           blur=[(8, 615, 130, 640)], out='comp/e.jpg'), 5)
add(framed(1797643583394, 4, 'Re-run: Hydrogen answers, every reply valid on the first try',
           'After 4 of 10 searches: Hydrogen 2 done, 2 ok, valid JSON 100% first try · 31.2 s · about $0.024 per search',
           crop=(0, 78, 1209, 636), patches=[HAIKU_CARD], out='comp/f.jpg'), 7)
add(framed(1797643944903, 4, 'Finished: 10 of 10',
           'Hydrogen 5 done, 5 ok, 100% valid JSON, 30.3 s, $0.025 per search · results saved to test-results/ai-test-results.json',
           crop=(0, 78, 1209, 640), patches=[HAIKU_CARD], out='comp/g.jpg'), 7)

c = Image.new('RGB', (W, H), BG); dr = ImageDraw.Draw(c)
dr.text((W // 2, 130), 'Results: three models, same 5 products', font=font('b', 60), fill=INK, anchor='ma')
pill(dr, W // 2 + 250, 52, 'Haiku and Sonnet: 18 Dec · Hydrogen: 19 Dec')
cols = ['Model', 'Success', 'Valid JSON\n1st try', 'Retries', 'Latency\n/ search', 'First words\n(streamed)', 'Cost /\n1,000 searches']
xs = [250, 560, 780, 990, 1170, 1400, 1670]
for x, t in zip(xs, cols): dr.multiline_text((x, 270), t, font=font('s', 26), fill=MUTED, anchor='ma', align='center', spacing=4)
rows = [('Claude Haiku 5.5', '5/5', '100%', '0', '25.9 s', '8.7 s', '$2.11'),
        ('Claude Sonnet 5.5', '5/5', '100%', '0', '24.6 s', '7.0 s', '$33.30'),
        ('Gemini 4 Hydrogen', '5/5', '100%', '0', '30.3 s', '13.1 s', '$25.41')]
for yi, vals in enumerate(rows):
    y = 400 + yi * 105
    dr.rounded_rectangle([90, y - 25, W - 90, y + 68], 16, fill='white', outline=(226, 224, 236))
    for x, v in zip(xs, vals): dr.text((x, y + 4), v, font=font('b' if x == xs[-1] else 's', 34), fill=PURPLE if x == xs[-1] else INK, anchor='ma')
dr.text((W // 2, 740), 'None of the three broke the JSON, so the retry was not needed on these runs.', font=font('m', 34), fill=INK, anchor='ma')
dr.text((W // 2, 800), 'The real failure was a request that never got an answer (free-tier limit). Haiku does the same job at 1/16 of Sonnet\u2019s cost, 1/12 of Hydrogen\u2019s.',
        font=font('r', 24), fill=MUTED, anchor='ma')
dr.text((W // 2, 840), 'Latency includes reading four shopping sites. Haiku and Sonnet cost = Claude CLI estimate; Hydrogen = tokens at $1.50 / $7.50 per million.',
        font=font('r', 24), fill=MUTED, anchor='ma')
c.save('comp/results.jpg', quality=94); add('comp/results.jpg', 10)
add(card([('h', 'What the test showed'), ('k', 'A valid-JSON check is not enough: a model can also fail by not answering.'),
          ('k', 'So every call has a timeout, every reply is checked, and a bad reply gets one retry with the error.'),
          ('k', 'The 5 \u201chaiku\u201d rows of the 19 Dec run actually ran on Hydrogen (Settings was on Gemini), so they are left out.'),
          ('p', ''), ('p', 'Code, results table and raw data: github.com/saurabhmangal/price-compare-ai')], 'comp/end.jpg', top=280), 8)
open('scenes/list.txt', 'w').write(''.join(f"file '{f}'\n" for f in sorted(os.listdir('scenes')) if f.endswith('.mp4') and 'part' not in f))
