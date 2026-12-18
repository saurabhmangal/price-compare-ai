# Builds the real-run video from screenshots of my Chrome taken during the 18 Dec 2026 run. Kept for reference:
# the screenshot paths point to the session that recorded them, so it does not run elsewhere.
# Real demo: screenshots of the user's own Chrome during the 18 Dec two-model run, cropped below the tab strip and bookmarks bar.
import os, subprocess, json
from PIL import Image, ImageDraw, ImageFont
W, H, BAR = 1920, 1080, 72
SRC = '/tmp/claude-tool-results/0797efa9-f04b-572d-9768-5be0ca367e69/mcp-remote-devices-blob-'
def src(ms): return [SRC + f for f in os.listdir(SRC[:-len('mcp-remote-devices-blob-')]) if f.startswith('mcp-remote-devices-blob-' + str(ms))][0] if False else \
    os.path.join(os.path.dirname(SRC), [f for f in os.listdir(os.path.dirname(SRC)) if f.startswith('mcp-remote-devices-blob-' + str(ms))][0])
F = '/usr/share/fonts/opentype/inter/'
def font(w, s): return ImageFont.truetype(F + {'b': 'Inter-Bold.otf', 's': 'Inter-SemiBold.otf', 'r': 'Inter-Regular.otf', 'm': 'Inter-Medium.otf'}[w], s)
INK, MUTED, PURPLE, BG, DARK, GREEN = (17, 24, 39), (100, 110, 125), (109, 40, 217), (247, 246, 251), (20, 18, 32), (6, 118, 71)
os.makedirs('comp', exist_ok=True); os.makedirs('scenes', exist_ok=True)

def pill(d, xr, y, text, bg=(220, 252, 231), fg=GREEN):
    f = font('s', 22); w = d.textlength(text, font=f)
    d.rounded_rectangle([xr - w - 36, y, xr, y + 40], 20, fill=bg); d.text((xr - w - 18, y + 7), text, font=f, fill=fg)

def framed(ms, step, title, sub, crop=None, out=None):
    im = Image.open(src(ms)).convert('RGB')
    s = im.width / 1511
    if ms == 1797610515355:                        # blur the Windows user path on the Settings page
        from PIL import ImageFilter
        box = (408, 240, 760, 258); im.paste(im.crop(box).filter(ImageFilter.GaussianBlur(5)), box[:2])
    im = im.crop(crop if crop else (0, round(78 * s / 0.8 * 0.8 / s * s) if False else round(78), im.width, im.height))
    c = Image.new('RGB', (W, H), (243, 244, 247) if crop else DARK)
    ImageDraw.Draw(c).rectangle([0, 0, W, BAR], fill=DARK)
    scale = min(W / im.width, (H - BAR) / im.height)
    page = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    c.paste(page, ((W - page.width) // 2, BAR + (H - BAR - page.height) // 2))
    d = ImageDraw.Draw(c)
    d.rounded_rectangle([28, 18, 68, 54], 8, fill=PURPLE); d.text((48, 36), str(step), font=font('b', 22), fill='white', anchor='mm')
    d.text((86, 15), title, font=font('s', 26), fill='white'); d.text((86, 46), sub, font=font('r', 18), fill=(190, 186, 210))
    pill(d, W - 28, 16, 'Real run · my Chrome · 18 Dec 2026')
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
        f = {'h': font('b', 72), 's': font('m', 34), 'p': font('r', 28), 'k': font('s', 30)}[kind]
        col = {'h': INK, 's': PURPLE, 'p': MUTED, 'k': INK}[kind]
        d.text((W // 2, y), text, font=f, fill=col, anchor='ma'); y += {'h': 104, 's': 62, 'p': 46, 'k': 54}[kind]
    if tag: pill(d, W // 2 + 250, top - 110, 'Real run · my Chrome · 18 Dec 2026')
    c.save(out, quality=94); return out

n = 0
def add(img, secs, fade=True):
    global n; still(img, secs, f'scenes/{n:02d}.mp4', fade); n += 1

add(card([('h', 'Price Compare AI · v2.2'), ('s', 'Chrome extension · LLM pick with Claude Haiku'),
          ('p', 'Streaming replies  ·  JSON Schema validation with one retry  ·  two-model test'),
          ('p', 'Recorded on my own Chrome: live Flipkart, Myntra, Meesho and Ajio, real Claude answers')], 'comp/title.jpg'), 5)
add(framed(1797610515355, 1, 'Connected to Claude Haiku', 'Settings: Claude Code on this computer · LLM pick model = Haiku · JSON as text, streamed, validated', out='comp/settings.jpg'), 5.5)
STREAM = [(1797611570510, 'Sites read; Rules is sure on Ajio, the other three go to Claude Haiku', 2.6),
          (1797611575969, 'Waiting for the first words…', 1.6),
          (1797611578036, 'The JSON reply streams in; each card already shows its pick (checking…)', 3.4),
          (1797611581374, 'Whole reply checked against the JSON Schema: ✓ Reply 1 valid', 3.4),
          (1797611623917, 'Result: lowest price ₹577 on Myntra; Meesho kept out (brand not verified)', 4.5)]
for i, (ms, sub, secs) in enumerate(STREAM):
    add(framed(ms, 2, 'Streaming: LLM pick on Claude Haiku, live', sub, out=f'comp/stream{i}.jpg'), secs, fade=(i == 0))
    if i == 2:
        add(framed(ms, 2, 'Streaming: LLM pick on Claude Haiku, live', 'Close-up: the reply as it arrives, while the cards show the picks',
                   crop=(200, 110, 995, 500), out='comp/stream_zoom.jpg'), 3.6, fade=False)
    if i == 3:
        add(framed(ms, 2, 'Streaming: LLM pick on Claude Haiku, live', 'Close-up: validated · 11.1 s · first words after 9.1 s',
                   crop=(790, 200, 995, 600), out='comp/stream_zoom2.jpg'), 3.2, fade=False)
RETRY = [(1797611653924, 'Same search with the test setting that spoils the first reply on purpose', 2.4),
         (1797611663299, 'Reply 1 streams in…', 2.4),
         (1797611668820, '✗ Reply 1 invalid: "confidence must be one of high, medium, low" → retry once with that error', 4.2),
         (1797611680855, '✓ Reply 2 valid: the model fixed it; both calls counted in tokens and cost', 4.5)]
for i, (ms, sub, secs) in enumerate(RETRY):
    add(framed(ms, 3, 'Validation fails → one retry with the error message', sub, out=f'comp/retry{i}.jpg'), secs, fade=(i == 0))
    if i == 2:
        add(framed(ms, 3, 'Validation fails → one retry with the error message', 'Close-up: the validator\u2019s error goes back to the model',
                   crop=(790, 260, 995, 600), out='comp/retry_zoom.jpg'), 4.5, fade=False)
    if i == 3:
        add(framed(ms, 3, 'Validation fails → one retry with the error message', 'Close-up: ✗ Reply 1 invalid → ✓ Reply 2 valid',
                   crop=(790, 370, 995, 580), out='comp/retry_zoom2.jpg'), 4, fade=False)
TEST = [1797610815077, 1797610842449, 1797610876578, 1797610914722, 1797610967420, 1797611020260, 1797611106651, 1797611144445]
for i, ms in enumerate(TEST):
    add(framed(ms, 4, 'Two-model test: 5 products × Claude Haiku and Claude Sonnet',
               'Each search opens the four sites, streams the model\u2019s JSON reply, validates it · one screenshot about every 30 s',
               out=f'comp/test{i}.jpg'), 2.6 if i < len(TEST) - 1 else 4, fade=(i == 0))
# zoom on the final tiles and table
im = Image.open(src(1797611144445)); sc = im.width / 1209
add(framed(1797611144445, 5, 'Finished: 10 of 10, every reply valid JSON on the first try',
           'Live tiles: cost per search, valid-JSON rate, latency, time to first streamed words',
           crop=(round(205 * sc), round(450 * sc), round(1000 * sc), round(650 * sc)), out='comp/zoom.jpg'), 6)
d = json.load(open('/tmp/real-results.json'))['meta']['totals']['groups']
def row(g):
    m = d[g]; return m
h, s = row('llm:haiku'), row('llm:sonnet')
c = Image.new('RGB', (W, H), BG); dr = ImageDraw.Draw(c)
dr.text((W // 2, 150), 'Results from this run', font=font('b', 64), fill=INK, anchor='ma')
pill(dr, W // 2 + 250, 70, 'Real run · my Chrome · 18 Dec 2026')
cols = ['Model', 'Success', 'Valid JSON\n1st try', 'Retries', 'Latency\n/ search', 'First words\n(streamed)', 'Cost /\n1,000 searches']
xs = [190, 520, 760, 990, 1180, 1420, 1680]
for x, t in zip(xs, cols): dr.multiline_text((x, 300), t, font=font('s', 26), fill=MUTED, anchor='ma', align='center', spacing=4)
for yi, (name, m) in enumerate([('Claude Haiku 5.5', h), ('Claude Sonnet 5.5', s)]):
    y = 430 + yi * 110
    dr.rounded_rectangle([90, y - 25, W - 90, y + 70], 16, fill='white', outline=(226, 224, 236))
    vals = [name, f"{m['ok']}/{m['n']}", f"{100 * m['valid1'] // m['checked']}%", str(m['retried']), f"{m['ms'] / m['n'] / 1000:.1f} s",
            f"{m['ttft'] / m['ttftN'] / 1000:.1f} s", f"${m['cost'] / m['n'] * 1000:.2f}"]
    for x, v in zip(xs, vals): dr.text((x, y + 6), v, font=font('b' if x == xs[-1] else 's', 34), fill=PURPLE if x == xs[-1] else INK, anchor='ma')
dr.text((W // 2, 700), 'Same success and speed; Haiku costs about 16× less.', font=font('m', 34), fill=INK, anchor='ma')
dr.text((W // 2, 760), 'Latency includes reading four shopping sites; the model itself took about 11 s. The two models chose the same listing on 16 of 20 sites.',
        font=font('r', 24), fill=MUTED, anchor='ma')
dr.text((W // 2, 800), 'Costs are API-equivalent estimates (Claude plan). Full table: RESULTS.md in the repository.', font=font('r', 24), fill=MUTED, anchor='ma')
c.save('comp/results.jpg', quality=94); add('comp/results.jpg', 9)
add(card([('h', 'What the assignment asked'), ('k', '✓ Connected to Claude Haiku (Gemini Flash also supported with a key)'),
          ('k', '✓ Streaming: the reply appears while it arrives (first words after 7–9 s)'),
          ('k', '✓ JSON that follows a schema, validated every time, one retry with the error'),
          ('k', '✓ Two models compared: success, valid-JSON rate, latency, cost'),
          ('p', ''), ('p', 'Code, RESULTS.md and raw data: github.com/saurabhmangal/price-compare-ai')], 'comp/end.jpg', top=280), 6)
open('scenes/list.txt', 'w').write(''.join(f"file '{f}'\n" for f in sorted(os.listdir('scenes')) if f.endswith('.mp4') and 'part' not in f))
