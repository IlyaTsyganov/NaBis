"""Bundle a short-context Kim Vocal 2 model for the Windows test build.

The optional build dependency onnx==1.17.0 is not needed at runtime.
Use the unmodified Kim_Vocal_2.onnx from the UVR public model collection.
"""

from pathlib import Path
import sys


SOURCE_SHA256 = "ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b"


def bundle(source, app):
    import onnx

    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import audio_engine as audio

    if not audio.verify(source, SOURCE_SHA256):
        raise ValueError("Expected the original UVR Kim_Vocal_2.onnx")
    graph = onnx.load(str(source), load_external_data=False)
    # This convolutional graph can run on a multiple of 32 frames. Change
    # only the declared time axis, keeping all trained parameters intact.
    for io in (graph.graph.input, graph.graph.output):
        dims = io[0].type.tensor_type.shape.dim
        if [d.dim_value for d in dims[1:]] != [4, 3072, 256]:
            raise ValueError("Unexpected Kim Vocal 2 input or output shape")
        dims[3].dim_value = 128
    onnx.checker.check_model(graph)
    target = app / "weights" / audio.KIM_FILE
    target.parent.mkdir(exist_ok=True)
    onnx.save(graph, str(target))
    if not audio.verify(target, audio.KIM_SHA256):
        raise ValueError("Unexpected export. Check onnx==1.17.0 and the model version.")
    return target


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("app", type=Path)
    args = parser.parse_args()
    print(bundle(args.source, args.app))
