"""Multi-view plane sweep and surface reconstruction for calibrated pinhole images."""
import subprocess
from functools import lru_cache

import cv2
import numpy as np
from scipy.spatial import cKDTree

from pipeline import write_ply
from reuse import reuse_file


def depth_map(reference, neighbours, depths):
    """Warp two other views onto planes of constant reference-camera Z."""
    gray, projection, center = reference
    h, w = gray.shape
    inverse = np.linalg.inv(projection[:, :3])
    transforms = [(image, p[:, :3] @ inverse, p[:, :3] @ center + p[:, 3])
                  for image, p, _ in neighbours]
    best = np.full(gray.shape, np.inf, np.float32)
    indices = np.zeros_like(gray)
    left, right = best.copy(), best.copy()
    previous = best.copy()
    for i, depth in enumerate(depths):
        cost = np.zeros_like(best)
        for image, rotation, shift in transforms:
            homography = rotation.copy()
            homography[:, 2] += shift / depth
            warped = cv2.warpPerspective(image, homography, (w, h),
                                         flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
            cost += cv2.absdiff(gray, warped)
        cost = cv2.blur(cost, (5, 5))
        # Keep the two costs around the winning plane without a full cost volume.
        following = indices == i-1
        right[following] = cost[following]
        better = cost < best
        left[better] = previous[better]
        previous = cost
        indices[better] = i
        np.minimum(best, cost, out=best)
    # Reject flat patches, depth discontinuities and clipped depth estimates.
    texture = cv2.dilate(gray, np.ones((5, 5), np.uint8)) - cv2.erode(gray, np.ones((5, 5), np.uint8))
    valid = (texture > 12) & (best < 32) & (indices > 0) & (indices < len(depths)-1)
    valid &= cv2.absdiff(indices, cv2.medianBlur(indices, 5)) <= 1
    y, x = np.where(valid)
    rays = np.column_stack((x, y, np.ones(len(x)))) @ inverse.T
    a, b, c = left[y,x], best[y,x], right[y,x]
    shift = np.clip(.5*(a-c)/np.maximum(a+c-2*b, 1e-5), -.5, .5)
    z = depths[indices[y,x]] + shift*(depths[1]-depths[0])
    return center + rays*z[:, None], y, x


def silhouette_support(xyz, silhouettes):
    # A background pixel rules out a 3D point even if other surfaces occlude it.
    misses = np.zeros(len(xyz), dtype=np.int32)
    seen = np.zeros_like(misses)
    for projection, mask in silhouettes:
        h, w = mask.shape
        pixels = xyz @ projection[:, :3].T + projection[:, 3]
        valid = pixels[:, 2] > 1e-8
        u, v = np.rint(pixels[:, :2]/np.maximum(pixels[:, 2:], 1e-8)).astype(np.int64).T
        visible = valid & (u >= 0) & (v >= 0) & (u < w) & (v < h)
        seen += visible
        misses[visible] += mask[v[visible], u[visible]] == 0
    return misses <= np.maximum(1, seen//40)


def multiview(folder, cameras, points, report, planes, max_side=800):
    silhouettes = {}

    @lru_cache(maxsize=5)
    def view(i):
        name, projection, center = cameras[i]
        mode = cv2.IMREAD_UNCHANGED if name.lower().endswith('.png') else cv2.IMREAD_COLOR
        image = cv2.imread(str(folder / name), mode)
        if image is None:
            raise ValueError('Не удалось прочитать кадр для MVS.')
        if image.dtype != np.uint8 or image.ndim != 3:
            image = cv2.imread(str(folder / name))
        h, w = image.shape[:2]
        scale = min(1, max_side / max(w, h))
        image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        scaled = np.diag([image.shape[1]/w, image.shape[0]/h, 1]) @ projection
        if image.shape[2] == 4:
            if i not in silhouettes and np.any(image[:,:,3] == 0):
                mask = (image[:,:,3] > 16).astype(np.uint8)
                silhouettes[i] = scaled, cv2.dilate(mask, np.ones((5,5), np.uint8))
            image = image[:,:,:3].copy()
        return cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), scaled, center, image

    centers = np.array([c for _, _, c in cameras])
    low, high = np.percentile(points[:, :3], [1, 99], axis=0)
    span = np.max(high-low)
    if span <= 0:
        raise ValueError('Недостаточная глубина сцены для MVS.')
    voxel = span / min(400, max(220, max_side*.4))

    def cell_ids(xyz):
        # Flatten the bounded voxel grid to avoid sorting large arrays of triples.
        cells = np.floor((xyz-low)/voxel).astype(np.int32)
        return (cells[:,0]*1024 + cells[:,1])*1024 + cells[:,2]
    clouds = []
    for i, center in enumerate(centers):
        report('dense', dense_views=i, dense_total=len(cameras))
        gray, p, _, image = view(i)
        z = points[:, :3] @ p[2, :3] + p[2, 3]
        if (z > 0).sum() < 8:
            continue
        near, far = np.percentile(z[z > 0], [1, 99])
        depths = np.linspace(max(near * .5, near - .08*span), far + .08*span, planes)
        distances = np.linalg.norm(centers-center, axis=1)
        others = [j for j in np.argsort(distances) if distances[j] > voxel and
                  cameras[j][1][2, :3] @ p[2, :3] > .5][:2]
        if len(others) < 2:
            continue
        xyz, y, x = depth_map((gray, p, center), [view(j)[:3] for j in others], depths)
        inside = ((xyz > low-.15*span) & (xyz < high+.15*span)).all(axis=1)
        xyz = xyz[inside]
        rgb = image[y[inside], x[inside], ::-1]
        # One vote per camera per voxel.
        _, keep = np.unique(cell_ids(xyz), return_index=True)
        if len(keep):
            clouds.append(np.column_stack((xyz[keep], rgb[keep], np.full(len(keep), i))))
    if len(clouds) < 2:
        raise ValueError('MVS не нашёл перекрывающихся видов. Уменьшите шаг выборки.')
    cloud = np.concatenate(clouds)
    del clouds
    # Require independent support from another depth map in the same voxel.
    _, ids, counts = np.unique(cell_ids(cloud[:, :3]),
                               return_inverse=True, return_counts=True)
    mask = counts >= 2
    if mask.sum() < 32:
        raise ValueError('Слишком мало согласованных точек MVS. Добавьте перекрывающиеся кадры.')
    # Compact before aggregating: most occupied cells have just one vote.
    supported = mask[ids]
    ids = np.cumsum(mask)[ids[supported]]-1
    cloud, counts = cloud[supported], counts[mask]
    fused = np.column_stack([np.bincount(ids, weights=v)/counts for v in cloud[:, :6].T])
    directions = centers[cloud[:, 6].astype(int)] - cloud[:, :3]
    hints = np.column_stack([np.bincount(ids, weights=v) for v in directions.T])
    if len(silhouettes) >= 3:
        keep = silhouette_support(fused[:, :3], silhouettes.values())
        if keep.sum() >= 32:
            return fused[keep], hints[keep]
    return fused, hints


def sparse_hints(path, cameras, points):
    with (path / 'images.txt').open() as stream:
        lines = (line for line in stream if not line.startswith('#'))
        centers = {}
        for _, _, center in cameras:
            centers[next(lines).split()[0]] = center
            next(lines)
    with (path / 'points3D.txt').open() as stream:
        tracks = (line.split()[8::2] for line in stream if not line.startswith('#'))
        return np.array([np.mean([centers[k] for k in track], axis=0) - point[:3]
                         for point, track in zip(points, tracks)])


CLOUD = np.dtype([('xyz', '<f4', 3), ('normal', '<f4', 3), ('rgb', 'u1', 3)])


def write_cloud(filename, points, hints):
    if len(points) < 16:
        raise ValueError('Недостаточно точек для оценки нормалей.')
    xyz = points[:, :3]
    tree = cKDTree(xyz)
    data = np.empty(len(points), dtype=CLOUD)
    data['xyz'], data['rgb'] = xyz, points[:, 3:6]
    for start in range(0, len(points), 20000):
        part = slice(start, start+20000)
        neighbours = xyz[tree.query(xyz[part], k=16)[1]]
        neighbours -= neighbours.mean(axis=1, keepdims=True)
        normals = np.linalg.eigh(neighbours.transpose(0, 2, 1) @ neighbours)[1][:, :, 0]
        normals[(normals*hints[part]).sum(axis=1) < 0] *= -1
        data['normal'][part] = normals
    with filename.open('wb') as stream:
        stream.write(f'ply\nformat binary_little_endian 1.0\nelement vertex {len(points)}\n'.encode())
        for axis in ['x', 'y', 'z', 'nx', 'ny', 'nz']:
            stream.write(f'property float {axis}\n'.encode())
        stream.write(b'property uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n')
        data.tofile(stream)


def refine_mesh(output, cloud, xyz, faces):
    # Discard unsupported Poisson caps and transfer local colors from the fused cloud.
    with cloud.open('rb') as stream:
        for line in stream:
            if line.strip() == b'end_header':
                break
        samples = np.fromfile(stream, dtype=CLOUD)
    tree = cKDTree(samples['xyz'])
    spacing = tree.query(samples['xyz'][::max(1, len(samples)//20000)], k=2)[0][:,1]
    radius = max(np.median(spacing)*4, np.ptp(samples['xyz'], axis=0).max()/160)
    distance, ids = tree.query(xyz, k=3)
    supported = distance[:,0] <= radius
    triangles = faces[supported[faces].all(axis=1)]
    if not len(triangles):
        raise ValueError('У сетки нет опоры на точки MVS. Проверьте плотность облака.')
    used, remapped = np.unique(triangles.ravel(), return_inverse=True)
    weights = 1/np.maximum(distance[used], 1e-12)**2
    colors = np.einsum('ij,ijk->ik', weights/weights.sum(axis=1, keepdims=True), samples['rgb'][ids[used]])
    write_ply(output, xyz[used], np.rint(colors), remapped.reshape(-1, 3))
    return xyz[used], len(triangles)


def poisson(path, cloud, depth, report):
    report('mesh')
    output = path / 'mesh.ply'
    dense = cloud.name == 'dense.ply'
    with (path / 'colmap.log').open('a') as log:
        proc = subprocess.run(['colmap', 'poisson_mesher', '--input_path', str(cloud),
                               '--output_path', str(output), '--PoissonMeshing.depth', str(depth),
                               '--PoissonMeshing.point_weight', '4' if dense else '1',
                               '--PoissonMeshing.trim', '4', '--PoissonMeshing.num_threads', '4'],
                              cwd=path, stdout=log, stderr=subprocess.STDOUT)
    if proc.returncode or not output.exists():
        raise ValueError('Не удалось построить поверхность Пуассона. Проверьте облако точек.')
    counts = {}
    vertex_fields = []
    kind = None
    with output.open('rb') as stream:
        for line in stream:
            if line.startswith(b'element '):
                _, kind, count = line.split()
                counts[kind] = int(count)
            if kind == b'vertex' and line.startswith(b'property '):
                _, dtype, name = line.split()
                vertex_fields.append((name.decode(), {b'float':'<f4', b'uchar':'u1'}[dtype]))
            if line.strip() == b'end_header':
                break
        vertices = np.fromfile(stream, dtype=vertex_fields, count=counts.get(b'vertex', 0))
        if not counts.get(b'face') or not len(vertices):
            raise ValueError('Сетка пуста. Попробуйте более плотное облако.')
        xyz = np.column_stack([vertices[k] for k in 'xyz'])
        count = counts[b'face']
        if dense:
            faces = np.fromfile(stream, dtype=[('size','u1'), ('ids','<i4',3)], count=count)
            if len(faces) != count or np.any(faces['size'] != 3):
                raise ValueError('Неверный формат треугольников Пуассона.')
            xyz, count = refine_mesh(output, cloud, xyz, faces['ids'])
    bounds = np.ptp(xyz, axis=0).astype(float).round(3).tolist()
    report('mesh', vertices=len(xyz), faces=count, bounds=bounds)


def build_surface(folder, path, cameras, points, report, config, shared_cloud=None):
    cloud = path / 'dense.ply'
    if 'mvs_dense' in config['stages']:
        if shared_cloud:
            source, count, bounds = shared_cloud
            reuse_file(source, cloud)
        else:
            dense, hints = multiview(folder, cameras, points, report, config['planes'], config['max_side'])
            write_cloud(cloud, dense, hints)
            count = len(dense)
            bounds = np.ptp(dense[:, :3], axis=0).round(3).tolist()
        report('dense', dense_points=count, dense_bounds=bounds, bounds=bounds,
               dense_views=len(cameras), dense_total=len(cameras))
    else:
        cloud = path / 'oriented.ply'
        write_cloud(cloud, points, sparse_hints(path, cameras, points))
    if 'poisson' in config['stages']:
        poisson(path, cloud, config['depth'], report)
