# Delhi Metro found items

This directory contains a snapshot of 6,922 records across 224 stations from version 1 of the Delhi Metro Lost and Found Dataset. `forgetabhi` published it on Kaggle under Apache License 2.0. The data card attributes the original records to the Delhi Metro Rail Corporation and lists 13,713 source rows. [Kaggle dataset](https://www.kaggle.com/datasets/forgetabhi/delhi-metro-lost-and-found-dataset) · [Apache License 2.0](LICENSE)

The snapshot retains a standard item type, receiving station, timestamp in India Standard Time, and a small allowlist of color and material terms. The preparation script filters other item types and strips raw notes, owner details, and identifying numbers. Students can browse the inventory at `/open-data`, filter and search records, and export a filtered result or the full snapshot as CSV. Campus matching tests use fictional reports, original photos, and known pairs from the evaluation fixtures.

To reconstruct the snapshot, download version 1 from Kaggle and run:

```sh
python scripts/prepare-delhi-dataset.py path/to/kaggle-archive.zip --snapshot-date 2026-12-10
```
