#!/usr/bin/env python3
"""Ajio accuracy test - processes browser-extracted page text into structured results."""
import json, re, sys, os

PRODUCTS_FILE = os.path.join(os.path.dirname(__file__), '..', 'test-results', 'ai-test-results.json')
AJIO_RESULTS_FILE = os.path.join(os.path.dirname(__file__), '..', 'test-results', 'ajio-results.json')
JUDGMENTS_FILE = os.path.join(os.path.dirname(__file__), '..', 'test-results', 'judgments.json')

def load_products():
    with open(PRODUCTS_FILE) as f:
        data = json.load(f)
    return data['products']

def parse_ajio_text(text, query):
    """Parse page text from Ajio search results into structured listings."""
    listings = []
    if not text or 'no exact match' in text.lower() or 'no results' in text.lower():
        return listings

    # Ajio page text typically shows products in blocks
    # Look for price patterns and surrounding text
    lines = text.split('\n')
    current = {}
    for line in lines:
        line = line.strip()
        if not line:
            continue
        # Price pattern: ₹ followed by numbers
        price_match = re.search(r'₹\s*([\d,]+)', line)
        if price_match and current.get('title'):
            price = int(price_match.group(1).replace(',', ''))
            current['price'] = price
            # Check for MRP
            mrp_match = re.search(r'₹\s*([\d,]+)\s*₹\s*([\d,]+)', line)
            if mrp_match:
                current['price'] = int(mrp_match.group(1).replace(',', ''))
                current['mrp'] = int(mrp_match.group(2).replace(',', ''))
            if current.get('title') and current.get('price'):
                listings.append(dict(current))
                current = {}
        elif not current.get('title') and len(line) > 3 and not line.startswith('₹'):
            current['title'] = line

    return listings[:10]  # max 10

def normalize(s):
    """Normalize a string for comparison."""
    return re.sub(r'[^a-z0-9\s]', '', s.lower()).strip()

def rules_match(query, listings):
    """Apply rules-based matching to pick the best listing."""
    if not listings:
        return {'answer': 'not-available', 'price': None, 'title': None}

    query_norm = normalize(query)
    query_words = set(query_norm.split())

    best = None
    best_score = -1

    for listing in listings:
        title_norm = normalize(listing.get('title', ''))
        title_words = set(title_norm.split())

        # Word overlap score
        overlap = len(query_words & title_words)
        total = len(query_words)
        score = overlap / total if total > 0 else 0

        # Bonus for key brand/model words appearing
        brand_words = query_words - {'men', 'women', 'pack', 'of', 'cm', 'ml', 'book', 'kg', 'litre'}
        brand_overlap = len(brand_words & title_words)
        score += brand_overlap * 0.1

        if score > best_score:
            best_score = score
            best = listing

    # Threshold: at least 40% word overlap to consider a match
    if best_score < 0.4:
        return {'answer': 'not-available', 'price': None, 'title': None}

    return {
        'answer': 'available',
        'price': best.get('price'),
        'title': best.get('title')
    }

def save_result(product_idx, query, category, page_text, listings, rules_pick):
    """Save a single product's Ajio test result."""
    try:
        with open(AJIO_RESULTS_FILE) as f:
            results = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        results = {'products': [], 'ajio_checks': []}

    # Check if already done
    done_indices = {r['product'] for r in results['ajio_checks']}
    if product_idx in done_indices:
        # Update existing
        for r in results['ajio_checks']:
            if r['product'] == product_idx:
                r['listings_count'] = len(listings)
                r['rules'] = rules_pick
                break
    else:
        results['ajio_checks'].append({
            'product': product_idx,
            'query': query,
            'category': category,
            'site': 'ajio',
            'listings_count': len(listings),
            'rules': rules_pick
        })

    with open(AJIO_RESULTS_FILE, 'w') as f:
        json.dump(results, f, indent=2)

    return len(results['ajio_checks'])

def process_page(product_idx, query, category, page_text):
    """Process a single product's page text and save results."""
    listings = parse_ajio_text(page_text, query)
    rules_pick = rules_match(query, listings)
    done = save_result(product_idx, query, category, page_text, listings, rules_pick)
    return {
        'product': product_idx,
        'query': query,
        'listings': len(listings),
        'rules_answer': rules_pick['answer'],
        'rules_price': rules_pick['price'],
        'done_total': done
    }

def get_progress():
    """Check how many products are done."""
    try:
        with open(AJIO_RESULTS_FILE) as f:
            results = json.load(f)
        return len(results['ajio_checks'])
    except:
        return 0

def summary():
    """Print summary of Ajio test results."""
    try:
        with open(AJIO_RESULTS_FILE) as f:
            results = json.load(f)
    except FileNotFoundError:
        print("No results yet.")
        return

    checks = results['ajio_checks']
    total = len(checks)
    available = sum(1 for c in checks if c['rules']['answer'] == 'available')
    not_available = sum(1 for c in checks if c['rules']['answer'] == 'not-available')

    print(f"Ajio Test Results: {total}/50 products tested")
    print(f"  Available: {available}")
    print(f"  Not available: {not_available}")

    # By category
    cats = {}
    for c in checks:
        cat = c['category']
        if cat not in cats:
            cats[cat] = {'total': 0, 'available': 0}
        cats[cat]['total'] += 1
        if c['rules']['answer'] == 'available':
            cats[cat]['available'] += 1

    print("\nBy category:")
    for cat, v in sorted(cats.items()):
        print(f"  {cat}: {v['available']}/{v['total']} available")

if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'summary':
        summary()
    elif len(sys.argv) > 1 and sys.argv[1] == 'progress':
        print(get_progress())
    else:
        products = load_products()
        for i, p in enumerate(products):
            print(f"{i}: {p['q']} [{p['cat']}]")
