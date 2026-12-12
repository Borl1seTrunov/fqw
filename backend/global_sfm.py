"""Run GLOMAP in isolation so native solver failures cannot stop the worker."""
import sys

import pycolmap


if __name__ == '__main__':
    database, images, models, minimum, fixed_focal = sys.argv[1:]
    options = pycolmap.GlobalPipelineOptions()
    options.num_threads = 4
    options.mapper.num_threads = 4
    options.min_num_matches = int(minimum)
    options.min_model_size = 4
    options.mapper.bundle_adjustment.refine_focal_length = not int(fixed_focal)
    pycolmap.global_mapping(database, images, models, options)
