"""Build the public catalog from Kaggle's Delhi Metro archive without copying free text."""
import argparse
import csv
import hashlib
import io
import json
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zipfile import ZipFile

GROUPS = {
    'Bags': 'BAG|HAND BAG|JUTE BAG|SLING BAG|TROLLEY BAG|BACKPACK|LAPTOP BAG|LUNCH BAG|SUITCASE|PURSE',
    'Bottles': 'BOTTLE|WATER BOTTLE|FLASK|THERMOS',
    'Books & stationery': 'BOOK|BOOKS|NOTEBOOK|NOTE BOOK|DIARY|PEN|PENCIL BOX|CALCULATOR',
    'Electronics': 'MOBILE|BASIC MOBILE|EARBUD|EARBUDS|EARBUDS CASE|HEADPHONE|HEADPHONES|LAPTOP|POWER BANK|PEN DRIVE|CHARGER|NECK BAND',
    'Keys': 'KEY|KEYS|KEY RING|KEYRING|KEY CHAIN|KEYCHAIN',
    'Clothing': 'JACKET|SHOES|SHIRT|T SHIRT|SWEATER|COAT|CLOTHES|BLANKET',
    'Accessories': 'WATCH|HELMET|UMBRELLA|LUNCH BOX|POUCH|SPECTACLE|SPECTACLES|SUNGLASSES',
}
CATEGORY = {name: group for group, names in GROUPS.items() for name in names.split('|')}
SAFE_WORDS = re.compile(r'\b(black|white|blue|red|grey|gray|green|yellow|pink|brown|purple|orange|silver|steel|metal|plastic|leather|cotton|cloth|paper|canvas|wired|wireless)\b', re.I)
DELHI_TIME = timezone(timedelta(hours=5, minutes=30))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('archive', type=Path)
    parser.add_argument('--snapshot-date', required=True, help='Date the source archive was retrieved, YYYY-MM-DD')
    args = parser.parse_args()
    datetime.strptime(args.snapshot_date, '%Y-%m-%d')
    records = []
    station_frequency = Counter()
    seen = set()
    upstream = 0
    with ZipFile(args.archive) as archive, archive.open('delhimetrorail.csv') as file:
        for original in csv.DictReader(io.TextIOWrapper(file, encoding='utf-8-sig')):
            upstream += 1
            name = ' '.join(original['item_name'].upper().split())
            category = CATEGORY.get(name)
            station = ' '.join(original['station_name'].split())
            station_frequency[station.title()] += 1
            if not category or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9 ()&./-]{2,75}", station):
                continue
            try:
                when = datetime.strptime(f"{original['receiving_date']} {original['receiving_time']}", '%d/%m/%Y %H:%M:%S')
            except ValueError:
                continue
            occurred_at = when.replace(tzinfo=DELHI_TIME).isoformat()
            # Extract known descriptive words. Owner names, document details and free text stay in the source archive.
            features = sorted(set(word.lower() for word in SAFE_WORDS.findall(original['description'])))[:4]
            description = ', '.join(features).capitalize()
            fingerprint = (name, station, occurred_at, description)
            if fingerprint in seen:
                continue
            seen.add(fingerprint)
            key = hashlib.sha256('|'.join(fingerprint).encode()).hexdigest()[:20]
            records.append({'id': key, 'kind': 'found', 'title': name.title(), 'category': category,
                            'location': station.title(), 'occurredAt': occurred_at,
                            **({'description': description} if description else {})})
    records = [row for row in records if station_frequency[row['location']] >= 3]
    records.sort(key=lambda item: (item['occurredAt'], item['id']), reverse=True)
    assert upstream == 13713 and len(records) >= 120, 'Unexpected upstream snapshot or sample size'
    output = {
        'id': 'delhi-metro-found-items', 'title': 'Delhi Metro found items', 'publisher': 'Delhi Metro dataset on Kaggle',
        'source': 'https://www.kaggle.com/datasets/forgetabhi/delhi-metro-lost-and-found-dataset',
        'license': 'Apache 2.0', 'licenseUrl': 'https://www.apache.org/licenses/LICENSE-2.0',
        'retrievedOn': args.snapshot_date, 'timeZone': 'Asia/Kolkata', 'upstreamRows': upstream,
        'description': 'Cleaned records of real items received by Delhi Metro from December 2021 to March 2024. Browse and download item types, receiving stations, and local times.',
        'records': records,
    }
    target = Path('datasets/delhi-metro.json')
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{len(records)} safe records across {len({item["location"] for item in records})} stations from {upstream} source rows.')

if __name__ == '__main__':
    main()
