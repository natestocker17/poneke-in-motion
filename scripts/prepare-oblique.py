"""Render a north-up, fixed-angle alternative for devices without WebGL2.
Requires moderngl (EGL), Pillow and numpy, after texture terrain & buildings.
"""
from io import BytesIO
from pathlib import Path
import gzip
import json
import math
import struct
import moderngl as gl
import numpy as np
from PIL import Image

DATA = Path(__file__).resolve().parents[1] / 'dist/data'
WORLD = math.tau * 6378137
west, south, east, north = 19455000, -5056600, 19457200, -5053300
width, height = 3960, 5940


def ground():
    raster = np.zeros((7 * 256, 6 * 256))
    for key in json.loads((DATA / 'high-elevation.json').read_text()):
        zoom, x, y = map(int, key.split('/'))
        if zoom != 15:
            continue
        i, j = (y-20514)*256, (x-32290)*256
        rgb = np.array(Image.open(DATA / 'high-elevation' / (key+'.png')))
        raster[i:i+256, j:j+256] = rgb @ [256., 1., 1/256] - 32768.
    return raster


def render():
    dem = ground()
    ctx = gl.create_standalone_context(backend='egl')
    fb = ctx.simple_framebuffer((width, height), components=4)
    fb.use()
    fb.clear(0, 0, 0, 0)
    ctx.enable(gl.DEPTH_TEST)
    program = ctx.program(vertex_shader="""#version 330
        in vec3 position;
        in vec2 tex;
        out vec2 uv;
        void main(){gl_Position=vec4(position,1.);uv=tex;}
    """, fragment_shader="""#version 330
        uniform sampler2D photo;
        in vec2 uv;
        out vec4 color;
        void main(){color=vec4(texture(photo,uv).rgb,1.);}
    """)
    for tile in json.loads((DATA / 'textured-buildings.json').read_text()):
        data = gzip.decompress((DATA / 'models' / (tile['key']+'.bin')).read_bytes())
        n, = struct.unpack_from('<I', data)
        geo = np.frombuffer(data, '<u2', 5*n, 4).reshape(-1, 5) / 65535.
        x, y, z = (geo[:, :3] * tile['span'] + tile['origin']).T
        i = ((.5-y/WORLD)*2**23).astype(int) - 20514*256
        j = ((.5+x/WORLD)*2**23).astype(int) - 32290*256
        relative = z - dem[i, j]
        geo[:, 0] = 2*(x-west)/(east-west)-1
        geo[:, 1] = 2*(y+.82*relative-south)/(north-south)-1
        geo[:, 2] = -relative/200
        im = Image.open(BytesIO(data[4+10*n:])).convert('RGB')
        tex = ctx.texture(im.size, 3, im.tobytes())
        tex.use()
        tex.build_mipmaps()
        vbo = ctx.buffer(geo.astype('f4').tobytes())
        vao = ctx.simple_vertex_array(program, vbo, 'position', 'tex')
        vao.render(gl.TRIANGLES)
        vao.release()
        vbo.release()
        tex.release()
    img = Image.frombytes('RGBA', (width, height), fb.read(components=4)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    img.save(DATA / 'oblique.webp', quality=87)
    lat = lambda y: math.degrees(math.atan(math.sinh(y/6378137)))
    (DATA / 'oblique.json').write_text(json.dumps([[lat(south), west*360/WORLD], [lat(north), east*360/WORLD]]))


if __name__ == '__main__':
    render()
