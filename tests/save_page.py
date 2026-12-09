#!/usr/bin/env python3
"""Save page text passed via stdin to a product file, then process it."""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
from ajio_parser import process_and_save

PRODUCTS_FILE = os.path.join(os.path.dirname(__file__), '..', 'test-results', 'ai-test-results.json')

idx = int(sys.argv[1])
with open(PRODUCTS_FILE) as f:
    products = json.load(f)['products']
query = products[idx]['q']

text = sys.stdin.read()

# Save raw text
pages_dir = os.path.join(os.path.dirname(__file__), 'page_texts')
os.makedirs(pages_dir, exist_ok=True)
with open(os.path.join(pages_dir, f'product_{idx}.txt'), 'w') as f:
    f.write(text)

process_and_save(idx, query, text)
