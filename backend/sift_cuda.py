"""Isolate native CUDA failures from the API process."""
import sqlite3
import sys
from pathlib import Path

import pycolmap as p


def check_pairs(conn, pair_file):
    ids = dict(conn.execute('SELECT name, image_id FROM images'))
    expected = set()
    for line in pair_file.read_text().splitlines():
        a, b = sorted(ids[name] for name in line.split(' '))
        expected.add(2147483647 * a + b)
    actual = {row[0] for row in conn.execute('SELECT pair_id FROM matches')}
    if not expected or actual != expected:
        raise ValueError('GPU match list differs from the requested pairs')


def sift(folder, path, peak, device, dataset=None):
    db = path / 'cuda.db'
    options = p.FeatureExtractionOptions()
    options.sift.peak_threshold = peak
    reader = p.ImageReaderOptions(camera_model='SIMPLE_PINHOLE')
    reader.default_focal_length_factor = 5 if (dataset or folder.name).lower() == 'dinoring' else 1.2
    p.extract_features(db, folder, (path / 'frames.txt').read_text().splitlines(),
                       camera_mode=p.CameraMode.SINGLE, reader_options=reader,
                       extraction_options=options, device=device)
    pair_file = path / 'pairs.txt'
    if pair_file.exists():
        pairing = p.ImportedPairingOptions(match_list_path=pair_file)
        p.match_image_pairs(db, pairing_options=pairing, device=device)
    else:
        p.match_exhaustive(db, device=device)
    # COLMAP 3.8 reads pose priors from images, even when none are set.
    with sqlite3.connect(db) as conn:
        if pair_file.exists():
            check_pairs(conn, pair_file)
        if not conn.execute('SELECT 1 FROM two_view_geometries WHERE rows > 0').fetchone():
            raise ValueError('No verified pairs on GPU')
        for column in 'qw qx qy qz tx ty tz'.split():
            conn.execute(f'ALTER TABLE images ADD COLUMN prior_{column} REAL')


if __name__ == '__main__':
    sift(Path(sys.argv[1]), Path(sys.argv[2]), float(sys.argv[3]), p.Device.cpu if 'cpu' in sys.argv[5:] else p.Device.cuda, sys.argv[4] if len(sys.argv)>4 else None)
