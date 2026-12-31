# NaBis Sidebar for macOS

The app is free. No donation, sign-in or separate model download is required.
Use recordings you have permission to process. The bundled MMS checkpoint
is for noncommercial use. The license of each component remains its own.

## Speech and timing

- Whisper by OpenAI, converted to CTranslate2 by SYSTRAN. [Whisper base](https://huggingface.co/Systran/faster-whisper-base/tree/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66), [MIT license and copyright](https://github.com/openai/whisper/blob/main/LICENSE).
- Russian CTC. [wav2vec2-large-ru-golos by bond005](https://huggingface.co/bond005/wav2vec2-large-ru-golos), [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). The quantized [ONNX Community checkpoint](https://huggingface.co/onnx-community/wav2vec2-large-ru-golos-ONNX/tree/ba91b146009d5e0dec175d161a7eb1f769cf6fa3) is bundled as `ru-golos.onnx`.
- [Meta AI MMS-300M forced aligner](https://ai.meta.com/blog/multilingual-model-speech-recognition/), [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). [Transformers conversion by MahmoudAshraf](https://huggingface.co/MahmoudAshraf/mms-300m-1130-forced-aligner), [ONNX conversion by tatsu020](https://huggingface.co/tatsu020/mms-300m-fa-onnx), [8-bit quantization by stxpan](https://huggingface.co/stxpan/mms-300m-fa-onnx-int8/tree/0aab547834730318b4bcb41fad26df5ac07d7dc1). NaBis ships the resulting model unchanged.

## Separation

- Kim Vocal 2 by Kimberley Jensen. [Permission for use and redistribution](https://github.com/KimberleyJensen/Mel-Band-Roformer-Vocal-Model/issues/18). See `app/weights/Kim-SOURCE.txt` and `app/weights/Mel-LICENSE.txt`.
- [Mel-Band RoFormer](https://huggingface.co/audiojs/mel-roformer) and [URKTV Fast V2](https://huggingface.co/urktv/urktv-separation). MIT notices are included in `app/weights`.

## Optional song identification

[ShazamIO](https://github.com/shazamio/ShazamIO) and [shazamio-core](https://github.com/shazamio/shazamio-core) are MIT-licensed third-party packages. Their copyright notices, licenses and Rust dependency notices are included under the corresponding *.dist-info/licenses directories in the bundled Python runtime. When online lyric lookup fails, this unofficial client may send Shazam a short acoustic signature and request metadata. It does not upload the recording.

## Runtime and media

NaBis uses Python, Node.js, yt-dlp, FFmpeg, ONNX Runtime, CTranslate2 and other components. Package metadata and bundled notices are in `runtime/lib/python3.12/site-packages`. The standalone FFmpeg binary distributed by [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) uses GPL features including x264. See [FFmpeg licensing](https://ffmpeg.org/legal.html), [source](https://ffmpeg.org/download.html) and [GPL](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html). Three.js notices are in `app/web/motion/THREE-LICENSE.txt` and [Manrope](https://github.com/sharanda/manrope) uses the SIL Open Font License.
