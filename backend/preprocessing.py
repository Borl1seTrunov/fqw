"""Non-destructive, versioned image transformations for mounted datasets."""
import hashlib
import json
import math
import tempfile
from pathlib import Path
from threading import Lock
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field


class Exposure(BaseModel):
    module: Literal['exposure']
    ev: float = Field(ge=-5, le=5)


class Scale(BaseModel):
    module: Literal['scale']
    percent: int = Field(ge=1, le=400)


class Rotate(BaseModel):
    module: Literal['rotate']
    angle: int = Field(ge=-360, le=360)


class Undistort(BaseModel):
    module: Literal['undistort']
    fx: float = Field(default=0, ge=0, le=100000)
    fy: float = Field(default=0, ge=0, le=100000)
    cx: float = Field(default=-1, ge=-1, le=100000)
    cy: float = Field(default=-1, ge=-1, le=100000)
    k1: float = Field(default=0, ge=-10, le=10)
    k2: float = Field(default=0, ge=-10, le=10)
    p1: float = Field(default=0, ge=-1, le=1)
    p2: float = Field(default=0, ge=-1, le=1)
    k3: float = Field(default=0, ge=-10, le=10)


class Denoise(BaseModel):
    module: Literal['denoise']
    strength: float = Field(default=30, gt=0, le=255)
    radius: int = Field(default=3, ge=1, le=10)


class Mask(BaseModel):
    module: Literal['mask']
    left: float = Field(default=10, ge=0, le=100)
    right: float = Field(default=90, ge=0, le=100)
    top: float = Field(default=10, ge=0, le=100)
    bottom: float = Field(default=90, ge=0, le=100)
    invert: int = Field(default=0, ge=0, le=1)


PreprocessingStep = Exposure | Scale | Rotate | Undistort | Denoise | Mask
MANIFEST = '.preprocess.json'
publish_lock = Lock()


def image_files(folder):
    return [p for p in sorted(folder.iterdir()) if not p.is_symlink() and p.is_file()
            and p.suffix.lower() in {'.png', '.jpeg', '.jpg', '.bmp', '.tiff'}
            and not p.name.startswith('.') and '\n' not in p.name]


def signature(files):
    info = [(p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in files]
    return hashlib.sha256(repr(info).encode()).hexdigest(), sum(t[1] for t in info)


def manifest(folder, verify=True):
    marker = folder / MANIFEST
    if folder.is_symlink() or marker.is_symlink() or not marker.is_file():
        return None
    try:
        data = json.loads(marker.read_text())
        if data.get('version') == 1 and (not verify or signature(image_files(folder))[0] == data['output']):
            return data
    except (OSError, ValueError, AttributeError, KeyError):
        pass
    return None


def transform(image, step):
    h, w = image.shape[:2]
    if isinstance(step, Undistort):
        fx = step.fx or max(w, h)
        cx = step.cx if step.cx >= 0 else (w-1)/2
        cy = step.cy if step.cy >= 0 else (h-1)/2
        camera = np.array([[fx, 0, cx], [0, step.fy or fx, cy], [0, 0, 1]], dtype=float)
        return cv2.undistort(image, camera, np.array([step.k1, step.k2, step.p1, step.p2, step.k3], float))
    if isinstance(step, Denoise):
        return cv2.bilateralFilter(image, 2*step.radius+1, step.strength, step.radius)
    if isinstance(step, Mask):
        x1, x2 = round(w*step.left/100), round(w*step.right/100)
        y1, y2 = round(h*step.top/100), round(h*step.bottom/100)
        if x1 >= x2 or y1 >= y2:
            raise ValueError('Маска должна иметь положительную ширину и высоту.')
        result = image.copy() if step.invert else np.zeros_like(image)
        result[y1:y2, x1:x2] = 0 if step.invert else image[y1:y2, x1:x2]
        return result
    if isinstance(step, Exposure):
        # Apply stops to linear light, then encode the result as sRGB.
        x = np.arange(256, dtype=np.float64) / 255
        linear = np.where(x <= .04045, x/12.92, ((x+.055)/1.055)**2.4)
        y = np.minimum(linear * 2**step.ev, 1)
        lut = np.where(y <= .0031308, 12.92*y, 1.055*y**(1/2.4)-.055)
        return cv2.LUT(image, np.rint(255*lut).astype(np.uint8))
    if isinstance(step, Scale):
        width, height = (max(1, round(d * step.percent / 100)) for d in (w, h))
        interpolation = cv2.INTER_AREA if step.percent < 100 else cv2.INTER_CUBIC
        matrix = None
    else:
        if step.angle % 90 == 0:
            return np.ascontiguousarray(np.rot90(image, -step.angle//90))
        matrix = cv2.getRotationMatrix2D(((w-1)/2, (h-1)/2), -step.angle, 1)
        c, s = np.abs(matrix[0, :2])
        width, height = math.ceil(w*c+h*s), math.ceil(w*s+h*c)
        matrix[:, 2] += ((width-w)/2, (height-h)/2)
    if width*height > 64_000_000:
        raise ValueError('Размер после обработки превышает 64 Мп. Уменьшите масштаб.')
    if matrix is None:
        return cv2.resize(image, (width, height), interpolation=interpolation)
    return cv2.warpAffine(image, matrix, (width, height), flags=cv2.INTER_CUBIC)


class ImagePipeline:
    def __init__(self, files, fingerprint):
        self.root = files[0].parent
        self.files = files
        self.fingerprint = fingerprint
        self.stages = []

    def apply(self, step):
        parent = self.files[0].parent
        params = step.model_dump()
        key = {'version': 1, 'source': self.fingerprint, 'step': params}
        name = f'{parent.name}_{step.module}'
        if len(name.encode()) > 230:
            raise ValueError('Слишком длинное имя папки предобработки.')
        with publish_lock:
            folder = self.root / name
            version = 1
            while folder.is_symlink() or folder.exists():
                data = manifest(folder)
                if data and all(data.get(k) == v for k, v in key.items()):
                    break
                version += 1
                folder = self.root / f'{name}_{version}'
            else:
                data = self._publish(folder, step, key)
            self.files = image_files(folder)
            self.fingerprint = data['output']
            self.stages.append(dict(folder=folder.name, width=data['width'], height=data['height']))
        return self.files

    def _publish(self, folder, step, key):
        # Write the whole stage privately. Failed runs never expose partial images.
        with tempfile.TemporaryDirectory(prefix='.processing-', dir=self.root) as tmp:
            directory = Path(tmp)
            if isinstance(step, Mask):
                height = width = 0
                for file in self.files:
                    gray = cv2.imread(str(file), cv2.IMREAD_GRAYSCALE)
                    if gray is None:
                        raise ValueError(f'Не удалось прочитать {file.name}.')
                    height, width = max(height, gray.shape[0]), max(width, gray.shape[1])
                if height*width > 64_000_000:
                    raise ValueError('Размер маски превышает 64 Мп.')
            for i, file in enumerate(self.files, 1):
                image = cv2.imread(str(file), cv2.IMREAD_COLOR)
                if image is None:
                    raise ValueError(f'Не удалось прочитать {file.name}.')
                if isinstance(step, Mask):
                    h, w = image.shape[:2]
                    image = cv2.copyMakeBorder(image, 0, height-h, 0, width-w, cv2.BORDER_CONSTANT)
                result = transform(image, step)
                if not cv2.imwrite(str(directory / f'{i:08d}.png'), result):
                    raise ValueError('Не удалось записать PNG. Проверьте права и свободное место.')
            if signature(self.files)[0] != self.fingerprint:
                raise ValueError('Снимки изменились во время обработки. Повторите запуск.')
            data = dict(key, width=result.shape[1], height=result.shape[0],
                        output=signature(image_files(directory))[0])
            (directory / MANIFEST).write_text(json.dumps(data))
            directory.chmod(0o755)
            directory.rename(folder)
        return data
