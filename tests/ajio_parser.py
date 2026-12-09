#!/usr/bin/env python3
"""
Parse Ajio search page text (from get_page_text) into structured product listings
and score them against a query using PCMatcher-equivalent logic.
"""
import re, json, os

RESULTS_FILE = os.path.join(os.path.dirname(__file__), '..', 'test-results', 'ajio-results.json')

def parse_ajio_page(text):
    """Parse Ajio page text into product items.

    Format observed:
    Brand
    Title text
    [rating | count]
    ₹sale_price ₹mrp (XX% off)
    BBS Price ₹price
    """
    items = []
    if not text:
        return items

    no_match = 'no exact match' in text.lower() or "we couldn't find" in text.lower() or 'no results' in text.lower()

    lines = text.split('\n')
    lines = [l.strip() for l in lines]

    # Find all price occurrences — these anchor product entries
    # Pattern: ₹XX,XXX followed by ₹YY,YYY (ZZ% off)
    i = 0
    while i < len(lines):
        line = lines[i]

        # Look for price pattern: ₹9,023 ₹14,999 (40% off)
        # or just ₹9,023
        price_pattern = re.findall(r'₹([\d,]+)', line)

        if price_pattern and len(price_pattern) >= 1:
            sale_price = int(price_pattern[0].replace(',', ''))
            mrp = int(price_pattern[1].replace(',', '')) if len(price_pattern) >= 2 else None

            # Skip tiny prices that are likely not real products (sub ₹100)
            if sale_price < 50:
                i += 1
                continue

            # Look backwards for brand and title
            brand = ''
            title = ''

            # Skip rating line if present (e.g. "4.5 | 59" or "3.7 | 6")
            look_back = i - 1
            if look_back >= 0 and re.match(r'^[\d.]+\s*\|\s*\d+', lines[look_back]):
                look_back -= 1

            # Title is the line before price (or before rating)
            if look_back >= 0:
                title = lines[look_back]
                look_back -= 1

            # Brand is the line before title
            if look_back >= 0:
                brand = lines[look_back]

            # Skip header/nav lines
            skip = {'home', 'filter', 'sort', 'categories', 'login', 'wishlist', 'cart',
                    'ajio', 'search', 'results for', 'showing', 'grid', 'sort by',
                    'sorted by -relevance', 'relevance', 'discount', 'price (lowest first)',
                    "what's new", 'price (highest first)', 'ratings', 'more', 'select category',
                    'bbs price', 'note:', 'refine by', 'shop for', 'women', 'men', 'tech',
                    'home & kitchen', 'electronics & appliances', 'category', 'price', 'brands',
                    'occasion', 'discount ranges', 'colors', 'size & fit', 'highlights',
                    'vibes', 'rating', 'more filters', 'please select'}

            if brand.lower() in skip or len(brand) > 80 or brand.startswith('('):
                brand = ''
            if title.lower() in skip or len(title) < 2:
                i += 1
                continue

            # Skip "BBS Price" lines
            if 'bbs price' in line.lower():
                i += 1
                continue

            # Skip "Items Found" type lines
            if 'items found' in title.lower() or 'items found' in brand.lower():
                i += 1
                continue

            full_title = f"{brand} {title}".strip() if brand else title

            # Clean up duplicated brand in title
            if brand and title.lower().startswith(brand.lower()):
                full_title = title

            if full_title and sale_price > 0:
                items.append({
                    'title': full_title,
                    'brand': brand,
                    'price': sale_price,
                    'mrp': mrp,
                    'url': ''
                })
        i += 1

    # Deduplicate by title+price
    seen = set()
    unique = []
    for it in items:
        key = (it['title'].lower()[:60], it['price'])
        if key not in seen:
            seen.add(key)
            unique.append(it)

    return unique


def tokenize(text):
    text = text.lower()
    text = re.sub(r'[^a-z0-9\s./-]', ' ', text)
    return [t for t in text.split() if t]


def score_match(query, title):
    q_tokens = tokenize(query)
    t_tokens = tokenize(title)
    if not q_tokens or not t_tokens:
        return 0.0

    matched = 0
    total_weight = 0

    for idx, qt in enumerate(q_tokens):
        weight = 1.5 if idx == 0 else (2.5 if re.match(r'^\d', qt) else 1.0)
        total_weight += weight

        if qt in t_tokens:
            matched += weight
        elif any(qt in tt or tt in qt for tt in t_tokens):
            matched += weight * 0.7

    return round(matched / total_weight, 3) if total_weight > 0 else 0


def pick_best(query, items, threshold=0.72):
    if not items:
        return None, []

    scored = []
    for it in items:
        s = score_match(query, it['title'])
        scored.append({**it, 'score': s})

    scored.sort(key=lambda x: (-x['score'], x.get('price', 999999)))
    best = scored[0] if scored and scored[0]['score'] >= threshold else None
    return best, scored[:5]


def process_and_save(idx, query, page_text):
    """Process page text for a product and save results."""
    items = parse_ajio_page(page_text)
    best, top5 = pick_best(query, items)

    # Clean top5 for JSON serialization
    top5_clean = []
    for t in top5:
        top5_clean.append({
            'title': t['title'],
            'price': t['price'],
            'mrp': t.get('mrp'),
            'score': t['score']
        })

    result = {
        'query': query,
        'itemCount': len(items),
        'best': {
            'title': best['title'],
            'price': best['price'],
            'mrp': best.get('mrp'),
            'score': best['score']
        } if best else None,
        'top5': top5_clean,
        'status': 'match' if best else 'no_match'
    }

    # Load, update, save
    if os.path.exists(RESULTS_FILE):
        with open(RESULTS_FILE) as f:
            data = json.load(f)
    else:
        data = {'results': {}}

    data['results'][str(idx)] = result
    with open(RESULTS_FILE, 'w') as f:
        json.dump(data, f, indent=2)

    status = 'MATCH' if best else 'NO MATCH'
    best_info = f" → {best['title'][:60]} @ ₹{best['price']} (score {best['score']})" if best else ""
    print(f"[{idx}] {query}: {status} ({len(items)} items){best_info}")
    return result


def summary():
    if not os.path.exists(RESULTS_FILE):
        print("No results yet.")
        return
    with open(RESULTS_FILE) as f:
        data = json.load(f)
    results = data.get('results', {})
    total = len(results)
    matches = sum(1 for r in results.values() if r['status'] == 'match')
    print(f"\nAjio Test: {total}/50 products tested")
    print(f"  Matches: {matches} ({matches/total*100:.1f}%)" if total else "")
    print(f"  No match: {total - matches}")


if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == 'summary':
        summary()
