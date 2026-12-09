#!/usr/bin/env python3
"""
Ajio accuracy test — parses page text from browser into structured listings,
then applies PCMatcher-equivalent scoring to find the best match.
Results saved to test-results/ajio-results.json
"""
import json, re, sys, os

RESULTS_FILE = os.path.join(os.path.dirname(__file__), '..', 'test-results', 'ajio-results.json')

# ── Load products ──
def load_products():
    with open(os.path.join(os.path.dirname(__file__), '..', 'test-results', 'ai-test-results.json')) as f:
        return json.load(f)['products']

# ── Parse Ajio page text into structured listings ──
def parse_ajio_text(text):
    """Parse the get_page_text output from an Ajio search page into item dicts."""
    items = []
    if not text or 'we couldn\'t find' in text.lower() or 'no results' in text.lower():
        return items

    # Ajio page text has patterns like:
    # Brand\nTitle\nRs. price\nRs. mrp  XX% OFF
    # or similar patterns with prices
    lines = [l.strip() for l in text.split('\n') if l.strip()]

    # Find price patterns to anchor item extraction
    i = 0
    while i < len(lines):
        # Look for price line: "Rs. 1234" or "₹1234" or "₹ 1,234"
        price_match = re.search(r'(?:Rs\.?|₹)\s*([\d,]+)', lines[i])
        if price_match and i >= 1:
            price = int(price_match.group(1).replace(',', ''))

            # Look backwards for brand and title
            # Typically: brand is 1-2 lines before price, title is right before price
            brand = ''
            title = ''
            mrp = None

            # Check if next line has MRP / discount
            if i + 1 < len(lines):
                mrp_match = re.search(r'(?:Rs\.?|₹)\s*([\d,]+)', lines[i + 1])
                disc_match = re.search(r'(\d+)%\s*(?:OFF|off)', lines[i + 1])
                if mrp_match:
                    candidate_mrp = int(mrp_match.group(1).replace(',', ''))
                    if candidate_mrp > price:
                        mrp = candidate_mrp

            # Brand is usually 2 lines before price, title 1 line before
            if i >= 2:
                brand = lines[i - 2]
                title = lines[i - 1]
            elif i >= 1:
                title = lines[i - 1]

            # Skip navigation/header lines
            skip_words = ['home', 'filter', 'sort', 'categories', 'login', 'wishlist',
                         'cart', 'ajio', 'search', 'results for', 'showing', 'items found',
                         'men', 'women', 'kids', 'new arrivals', 'brands']
            if brand.lower() in skip_words or len(brand) > 60:
                brand = ''
            if title.lower() in skip_words or len(title) < 3:
                i += 1
                continue

            # Clean up - avoid duplicates
            if brand and brand.lower() == title.lower():
                brand = ''

            full_title = f"{brand} {title}".strip() if brand else title

            if full_title and price > 0:
                items.append({
                    'title': full_title,
                    'brand': brand,
                    'price': price,
                    'mrp': mrp,
                    'url': ''  # We don't have URLs from text parsing
                })
        i += 1

    # Deduplicate
    seen = set()
    unique = []
    for it in items:
        key = (it['title'].lower(), it['price'])
        if key not in seen:
            seen.add(key)
            unique.append(it)

    return unique


# ── Simplified PCMatcher scoring (Python port of key logic) ──
def tokenize(text):
    """Tokenize like PCMatcher does."""
    text = text.lower()
    text = re.sub(r'[^a-z0-9\s./-]', ' ', text)
    tokens = text.split()
    return [t for t in tokens if len(t) > 0]

def token_match_score(query, title):
    """Score how well a title matches a query, like PCMatcher."""
    q_tokens = tokenize(query)
    t_tokens = tokenize(title)
    if not q_tokens or not t_tokens:
        return 0.0

    t_text = ' '.join(t_tokens)
    matched = 0
    total_weight = 0

    for i, qt in enumerate(q_tokens):
        # Weight: lead tokens matter more, numbers matter most
        weight = 1.5 if i == 0 else (2.5 if re.match(r'^\d', qt) else 1.0)
        total_weight += weight

        # Check for token match
        if qt in t_tokens:
            matched += weight
        elif any(qt in tt or tt in qt for tt in t_tokens):
            matched += weight * 0.7  # partial match

    score = matched / total_weight if total_weight > 0 else 0
    return round(score, 3)

def pick_best(query, items, threshold=0.72):
    """Pick the best matching item, like PCMatcher.pick()."""
    if not items:
        return None, []

    scored = []
    for it in items:
        full = f"{it.get('brand', '')} {it['title']}".strip()
        s = token_match_score(query, full)
        scored.append({**it, 'score': s, 'matchTitle': full})

    scored.sort(key=lambda x: (-x['score'], x.get('price', 999999)))

    best = scored[0] if scored and scored[0]['score'] >= threshold else None
    return best, scored[:5]  # Return top 5 for analysis


# ── Save/load results ──
def load_results():
    if os.path.exists(RESULTS_FILE):
        with open(RESULTS_FILE) as f:
            return json.load(f)
    return {'products': [], 'results': {}}

def save_result(idx, query, page_text, items, best, top5):
    data = load_results()
    data['results'][str(idx)] = {
        'query': query,
        'itemCount': len(items),
        'best': best,
        'top5': top5,
        'status': 'match' if best else 'no_match'
    }
    with open(RESULTS_FILE, 'w') as f:
        json.dump(data, f, indent=2)
    return data

def get_progress():
    data = load_results()
    done = set(int(k) for k in data.get('results', {}).keys())
    return done

def summary():
    data = load_results()
    results = data.get('results', {})
    total = len(results)
    matches = sum(1 for r in results.values() if r['status'] == 'match')
    no_match = total - matches
    print(f"\nAjio Test Summary: {total} products tested")
    print(f"  Matches found: {matches}")
    print(f"  No match: {no_match}")
    if total:
        print(f"  Match rate: {matches/total*100:.1f}%")

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'summary':
        summary()
    elif len(sys.argv) > 1 and sys.argv[1] == 'progress':
        done = get_progress()
        print(f"Done: {sorted(done)}")
        print(f"Remaining: {sorted(set(range(50)) - done)}")
    elif len(sys.argv) > 1 and sys.argv[1] == 'process':
        # Process a saved page text file: python run_ajio_test.py process <idx> <file>
        idx = int(sys.argv[2])
        text_file = sys.argv[3]
        products = load_products()
        query = products[idx]['q']
        with open(text_file) as f:
            text = f.read()
        items = parse_ajio_text(text)
        best, top5 = pick_best(query, items)
        save_result(idx, query, text, items, best, top5)
        status = 'MATCH' if best else 'NO MATCH'
        print(f"[{idx}] {query}: {status} ({len(items)} items parsed)")
        if best:
            print(f"  → {best['matchTitle']} @ ₹{best['price']} (score {best['score']})")
    else:
        print("Usage:")
        print("  python run_ajio_test.py summary    — show test summary")
        print("  python run_ajio_test.py progress   — show which products are done")
        print("  python run_ajio_test.py process <idx> <text_file>  — process a page text file")
