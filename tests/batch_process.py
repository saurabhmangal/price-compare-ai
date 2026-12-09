#!/usr/bin/env python3
"""Process saved page texts for Ajio test."""
import sys, os, json, glob
sys.path.insert(0, os.path.dirname(__file__))
from ajio_parser import process_and_save, summary

PRODUCTS_FILE = os.path.join(os.path.dirname(__file__), '..', 'test-results', 'ai-test-results.json')
PAGES_DIR = os.path.join(os.path.dirname(__file__), 'page_texts')

with open(PRODUCTS_FILE) as f:
    products = json.load(f)['products']

# Process all saved page texts
for f in sorted(glob.glob(os.path.join(PAGES_DIR, 'product_*.txt'))):
    idx = int(os.path.basename(f).replace('product_', '').replace('.txt', ''))
    query = products[idx]['q']
    with open(f) as fh:
        text = fh.read()
    process_and_save(idx, query, text)

summary()
