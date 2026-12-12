"""Frame and pair selection. Frame numbers are one-based in the original dataset."""
from time import perf_counter
from functools import lru_cache
from math import exp
from typing import Literal

import cv2
import networkx as nx
import numpy as np
from pydantic import BaseModel, Field
from preprocessing import PreprocessingStep


class SamplingStep(BaseModel):
    module: Literal['uniform', 'optical_flow', 'sharpest', 'blur', 'clipping', 'duplicates', 'deal', 'graph_cuts', 'min_cost']
    sharpness: float = Field(default=10, ge=0, le=1000000)
    dark: int = Field(default=5, ge=0, le=254)
    bright: int = Field(default=250, ge=1, le=255)
    clipped: float = Field(default=90, ge=0, le=100)
    similarity: float = Field(default=99, ge=0, le=100)
    stride: int = Field(default=1, ge=1, le=1000000)
    start: int = Field(default=0, ge=0, le=1000000)
    threshold: float = Field(default=12, gt=0, le=640)
    window: int = Field(default=3, ge=1, le=10000)
    neighbours: int = Field(default=6, ge=1, le=50)
    budget: int = Field(default=0, ge=0, le=1000000)
    beta: float = Field(default=5, ge=1, le=100)
    gamma: float = Field(default=1, ge=0, le=10)
    flow: int = Field(default=4, ge=1, le=10000)


def degree_equalized(edges, n, step):
    """DEAL, Eq. 4, assumed-success update. Edges have a fixed coverage prior."""
    components = nx.utils.UnionFind()
    degree = dict.fromkeys({v for edge in edges for v in edge}, 0)
    remaining = dict(edges)
    selected = []
    def gain(edge):
        a, b = edge
        factor = (step.beta if components[a] != components[b]
                  else exp(-step.gamma * min(degree[a], degree[b])))
        return remaining[edge] * factor

    for _ in range(min(step.budget or 2*n, len(edges))):
        a, b = max(remaining, key=gain)
        del remaining[a, b]
        selected.append((a, b))
        components.union(a, b)
        degree[a] += 1
        degree[b] += 1
    return selected


def graph_cuts(edges):
    """Remove s-t min-cut edges in each component, retaining nontrivial pairs."""
    graph = nx.Graph()
    graph.add_weighted_edges_from((a, b, max(1, round(1000*weight))) for (a, b), weight in edges.items())
    kept = set(edges)
    for nodes in nx.connected_components(graph):
        if len(nodes) < 3:
            continue
        _, (left, right) = nx.minimum_cut(graph.subgraph(nodes), min(nodes), max(nodes),
                                          capacity='weight')
        kept.difference_update(tuple(sorted(edge)) for edge in nx.edge_boundary(graph, left, right))
    return sorted(kept)


def min_cost(edges, flow):
    """Shah et al. split-node network. Unit capacity on each forward pair."""
    graph = nx.DiGraph()
    degree = {}
    for (a, b), score in edges.items():
        degree[a] = degree.get(a, 0) + 1
        degree[b] = degree.get(b, 0) + 1
        graph.add_edge(2*a+1, 2*b, capacity=1, weight=-max(1, round(1000*score)))
    if flow > len(edges):
        raise ValueError('Уменьшите поток до числа доступных пар или увеличьте окно соседей.')
    graph.add_node('s', demand=-flow)
    graph.add_node('t', demand=flow)
    for v, capacity in degree.items():
        graph.add_edge('s', 2*v, capacity=flow)
        graph.add_edge(2*v, 2*v+1, capacity=capacity)
        graph.add_edge(2*v+1, 't', capacity=flow)
    solution = nx.min_cost_flow(graph)
    return [(a, b) for a, b in edges if solution[2*a+1][2*b]]


class Sampler:
    def __init__(self, files):
        self.files = files
        self.gray = lru_cache(maxsize=12)(self._gray)
        self.features = lru_cache(maxsize=64)(self._features)
        self.probe = lru_cache(maxsize=20000)(self._probe)

    def _gray(self, index):
        image = cv2.imread(str(self.files[index-1]), cv2.IMREAD_GRAYSCALE)
        if image is None:
            raise ValueError(f'Не удалось прочитать кадр {index}.')
        scale = min(1, 640/max(image.shape))
        return cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)

    def _features(self, index):
        image = self.gray(index)
        keys, descriptors = cv2.ORB_create(nfeatures=600).detectAndCompute(image, None)
        return np.float32([k.pt for k in keys]), descriptors, np.array(image.shape[::-1])

    def _probe(self, a, b):
        first, da, size_a = self.features(a)
        second, db, size_b = self.features(b)
        if da is None or db is None:
            return 0, 0
        matches = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True).match(da, db)
        good = [m for m in matches if m.distance <= 60]
        if len(good) < 12:
            return 0, 0
        x = first[[m.queryIdx for m in good]]
        y = second[[m.trainIdx for m in good]]
        _, mask = cv2.findFundamentalMat(x, y, cv2.FM_RANSAC, 1.5, .99, 500)
        if mask is None or mask.sum() < 12:
            return 0, 0
        keep = mask.ravel().astype(bool)
        def coverage(xy, size):
            return len(np.unique(np.floor(4*xy[keep]/size), axis=0))/16
        score = (coverage(x, size_a)+coverage(y, size_b))/2
        return score, score*keep.sum()**2/len(good)

    def optical_flow(self, frames, threshold):
        selected = frames[:1]
        for frame in frames[1:]:
            a, b = self.gray(selected[-1]), self.gray(frame)
            if a.shape != b.shape:
                raise ValueError('Для оптического потока нужны кадры одного разрешения.')
            x = cv2.goodFeaturesToTrack(a, 500, .01, 6)
            # Do not silently drop a view if tracking is lost.
            if x is not None and len(x) >= 8:
                y, ok, _ = cv2.calcOpticalFlowPyrLK(a, b, x, None)
                back, reverse, _ = cv2.calcOpticalFlowPyrLK(b, a, y, None)
                valid = (ok & reverse).ravel().astype(bool) & (np.linalg.norm(back-x, axis=2).ravel() < 1.5)
                if valid.sum() >= 8 and np.median(np.linalg.norm((y-x)[valid], axis=2)) < threshold:
                    continue
            selected.append(frame)
        return selected

    def unique_frames(self, frames, similarity):
        # Mean absolute intensity difference on a common thumbnail grid.
        kept, thumbnails = [], []
        limit = (100-similarity)*2.55
        for index in frames:
            thumb = cv2.resize(self.gray(index), (64, 64), interpolation=cv2.INTER_AREA)
            if any(cv2.norm(thumb, prev, cv2.NORM_L1) <= limit*thumb.size for prev in thumbnails):
                continue
            kept.append(index)
            thumbnails.append(thumb)
        return kept

    def select(self, steps, pipeline=None, prefixes=None):
        self.seconds = 0
        self.step_seconds = []
        prefix = ()
        frames = list(range(1, len(self.files)+1))
        pairs = None
        for step in steps:
            # One cache per studio run. Each leaf includes the shared prefix once.
            if prefixes is not None:
                prefix += (step.model_dump_json(),)
                if prefix in prefixes:
                    frames, pairs, duration, self.files, pipeline.fingerprint, stages = prefixes[prefix]
                    self.step_seconds.append(duration)
                    self.seconds += duration
                    pipeline.files = self.files
                    pipeline.stages = list(stages)
                    continue
            start = perf_counter()
            if isinstance(step, PreprocessingStep):
                self.files = pipeline.apply(step)
                self.gray.cache_clear()
                self.features.cache_clear()
                self.probe.cache_clear()
            elif step.module == 'uniform':
                frames = frames[step.start::step.stride]
            elif step.module == 'blur':
                frames = [i for i in frames if cv2.Laplacian(self.gray(i), cv2.CV_32F).var() >= step.sharpness]
            elif step.module == 'clipping':
                if step.dark >= step.bright:
                    raise ValueError('Порог недосвета должен быть меньше порога пересвета.')
                def acceptable(i):
                    gray = self.gray(i)
                    return np.mean((gray <= step.dark) | (gray >= step.bright))*100 <= step.clipped
                frames = [i for i in frames if acceptable(i)]
            elif step.module == 'duplicates':
                frames = self.unique_frames(frames, step.similarity)
            elif step.module == 'sharpest':
                def sharpness(i):
                    return cv2.Laplacian(self.gray(i), cv2.CV_32F).var()
                frames = [max(frames[i:i+step.window], key=sharpness)
                          for i in range(0, len(frames), step.window)]
            elif step.module == 'optical_flow':
                frames = self.optical_flow(frames, step.threshold)
            else:
                candidates = pairs if pairs is not None else (
                    (a, b) for i, a in enumerate(frames) for b in frames[i+1:i+1+step.neighbours])
                edges = {}
                for edge in candidates:
                    coverage, reliability = self.probe(*edge)
                    if coverage:
                        edges[edge] = float(coverage if step.module == 'deal' else reliability)
                if not edges:
                    raise ValueError('Нет проверенных пар. Уменьшите шаг выборки или увеличьте окно соседей.')
                if step.module == 'deal':
                    pairs = degree_equalized(edges, len(frames), step)
                elif step.module == 'graph_cuts':
                    pairs = graph_cuts(edges)
                else:
                    pairs = min_cost(edges, step.flow)
            if pairs is not None:
                allowed = set(frames)
                pairs = [(a, b) for a, b in pairs if a in allowed and b in allowed]
                if not pairs:
                    raise ValueError('После отбора не осталось пар. Проверьте порядок модулей.')
                frames = sorted({i for pair in pairs for i in pair})
            duration = perf_counter()-start
            self.step_seconds.append(duration)
            self.seconds += duration
            if prefixes is not None:
                prefixes[prefix] = (frames, pairs, duration, self.files, pipeline.fingerprint, tuple(pipeline.stages))
        if not frames:
            raise ValueError('Выборка пуста. Проверьте фильтры и начальный индекс.')
        return frames, sorted(pairs or [])
