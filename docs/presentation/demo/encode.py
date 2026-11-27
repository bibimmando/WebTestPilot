# frames/*.jpg(30fps)를 demo.mp4(H.264, 1920x1080, 소리 없음)로 묶는다.
# ffmpeg는 imageio-ffmpeg 패키지에 든 것을 쓴다: pip install --user imageio-ffmpeg
import pathlib
import subprocess
import imageio_ffmpeg

HERE = pathlib.Path(__file__).parent
frames = sorted((HERE / "frames").glob("*.jpg"))
assert frames, "frames/가 비어 있다. 먼저 node capture.cjs"
subprocess.run([
    imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error",
    "-framerate", "30", "-i", str(HERE / "frames" / "%05d.jpg"),
    "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-vf", "scale=out_range=tv,format=yuv420p",
    "-movflags", "+faststart", "-an", str(HERE / "demo.mp4"),
], check=True)
print("ok", len(frames), "프레임 →", HERE / "demo.mp4")
