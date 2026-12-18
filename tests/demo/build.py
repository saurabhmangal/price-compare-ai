# Builds the simulated v2.2 demo video from the recorded frames: title, five captioned scenes, closing card, music.
import json, os, subprocess
from PIL import Image, ImageDraw, ImageFont
W, H = 1920, 1080
F = '/usr/share/fonts/opentype/inter/'
def font(w, s): return ImageFont.truetype(F + {'b': 'Inter-Bold.otf', 's': 'Inter-SemiBold.otf', 'r': 'Inter-Regular.otf', 'm': 'Inter-Medium.otf'}[w], s)
INK, MUTED, PURPLE, BG, DARK, AMBER = (17, 24, 39), (100, 110, 125), (109, 40, 217), (247, 246, 251), (20, 18, 32), (180, 83, 9)
BAR = 72
os.makedirs('comp', exist_ok=True); os.makedirs('scenes', exist_ok=True)

def badge(d, x, y, text):
    f = font('s', 22); w = d.textlength(text, font=f)
    d.rounded_rectangle([x - w - 36, y, x, y + 40], 20, fill=(254, 243, 199)); d.text((x - w - 18, y + 7), text, font=f, fill=AMBER)

def caption_frame(img, step, title, sub):
    c = Image.new('RGB', (W, H), DARK)
    page = img.resize((round((H - BAR) * 16 / 9), H - BAR), Image.LANCZOS)
    c.paste(page, ((W - page.width) // 2, BAR))
    d = ImageDraw.Draw(c)
    d.rounded_rectangle([28, 18, 28 + 40, 18 + 36], 8, fill=PURPLE); d.text((48, 36), str(step), font=font('b', 22), fill='white', anchor='mm')
    d.text((86, 15), title, font=font('s', 26), fill='white')
    d.text((86, 46), sub, font=font('r', 18), fill=(190, 186, 210))
    badge(d, W - 28, 16, 'Simulated run · stand-in AI · sample shop pages')
    return c

def card(lines, name):
    c = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(c)
    y = 300
    for kind, text in lines:
        f = {'h': font('b', 76), 's': font('m', 34), 'p': font('r', 28), 'k': font('s', 28)}[kind]
        col = {'h': INK, 's': PURPLE, 'p': MUTED, 'k': INK}[kind]
        d.text((W // 2, y), text, font=f, fill=col, anchor='ma'); y += {'h': 110, 's': 64, 'p': 46, 'k': 50}[kind]
    badge(d, W // 2 + 330, 190, 'Simulated run · stand-in AI · sample shop pages')
    c.save(name, quality=94)

def encode(listfile, out):
    tmp = out.replace('.mp4', '.part.mp4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listfile, '-vf', 'fps=30,format=yuv420p',
                    '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30', tmp], check=True)
    os.replace(tmp, out)

def still(png, secs, out):
    tmp = out.replace('.mp4', '.part.mp4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', '30', '-i', png, '-vf', f'format=yuv420p,loop=-1:1,trim=duration={secs},fade=t=in:st=0:d=0.4,fade=t=out:st={secs-0.4}:d=0.4',
                    '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30', tmp], check=True)
    os.replace(tmp, out)

card([('h', 'Price Compare AI · v2.2'), ('s', 'Chrome extension · LLM pick with Claude Haiku'),
      ('p', 'Streaming replies  ·  JSON Schema validation with one retry  ·  two-model test'),
      ('p', 'Connect with Claude Code, or with your own Anthropic or Gemini API key')], 'comp/title.jpg')
still('comp/title.jpg', 4.5, 'scenes/00-title.mp4')

SCENES = [
  ('1-settings', 1, 'Connect a model with your own API key', 'Settings → Anthropic key → Check key (free: it only lists models)', 1.0, 2.0),
  ('2-stream', 2, 'LLM pick on Claude Haiku, streamed', 'The JSON reply appears as it arrives; each site card shows its pick early, then it is validated', 1.0, 3.0),
  ('3-retry', 3, 'Validation fails → one retry with the error', 'First reply spoiled on purpose: the validator names the errors, they go back to the model, reply 2 passes', 1.0, 3.0),
  ('4-test', 4, 'Two-model test: Haiku vs Sonnet, 5 products', 'Success, valid JSON (first try / after retry), latency and cost per run · shown at 4× speed', 4.0, 3.0),
  ('5-usage', 5, 'Usage & cost', 'Tokens and cost for every search, from the token counts the API returns', 1.0, 2.0),
]
for name, step, title, sub, speed, hold in SCENES:
    times = json.load(open(f'frames/{name}/times.json'))
    lst = []
    for i, (f, t) in enumerate(times):
        out = f'comp/{name}-{i:05d}.jpg'
        caption_frame(Image.open(f'frames/{name}/{f}'), step, title, sub).save(out, quality=92)
        nxt = times[i + 1][1] if i + 1 < len(times) else t + hold * 1000 * speed
        lst.append(f"file '{os.path.abspath(out)}'\nduration {max(0.034, (nxt - t) / 1000 / speed):.3f}")
    lst.append(f"file '{os.path.abspath(out)}'")
    open(f'comp/{name}.txt', 'w').write('\n'.join(lst) + '\n')
    encode(f'comp/{name}.txt', f'scenes/{name}.mp4')
    print(name, 'ok')

card([('h', 'What the assignment asked'), ('k', '✓ Connected to Claude Haiku (or Gemini Flash with a key)'), ('k', '✓ Streaming: the reply appears while it arrives'),
      ('k', '✓ JSON that follows a schema, validated every time, one retry with the error'), ('k', '✓ Two-model test: success, valid-JSON rate, latency, cost'),
      ('p', ''), ('p', 'Code and results table: github.com/saurabhmangal/price-compare-ai'),
      ('p', 'This video uses a stand-in AI and sample shop pages, so its numbers are not real results')], 'comp/end.jpg')
still('comp/end.jpg', 6, 'scenes/99-end.mp4')
open('scenes/list.txt', 'w').write(''.join(f"file '{f}'\n" for f in sorted(os.listdir('scenes')) if f.endswith('.mp4') and 'part' not in f))
