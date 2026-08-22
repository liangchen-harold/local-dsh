const VERTEX_SHADER_SOURCE = `
  attribute vec2 a_position;

  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER_SOURCE = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform vec2 u_resolution;
  uniform float u_time;
  uniform vec2 u_pointer;
  uniform float u_pointer_strength;
  uniform sampler2D u_galaxy;
  uniform vec4 u_galaxy_rect;

  float hash21(vec2 point) {
    return fract(sin(dot(point, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec2 hash22(vec2 point) {
    float first = hash21(point);
    float second = hash21(point + vec2(37.17, 91.43));
    return vec2(first, second);
  }

  vec3 starLayer(vec2 point, float scale, float seed, float time) {
    vec2 gridPoint = point * scale;
    vec2 cell = floor(gridPoint);
    vec2 local = fract(gridPoint) - 0.5;
    vec2 offset = (hash22(cell + seed) - 0.5) * 0.76;
    vec2 delta = local - offset;
    float distanceToStar = length(delta);
    float identity = hash21(cell + vec2(seed * 4.7, seed * 8.3));
    float visibility = smoothstep(0.945, 0.997, identity);
    float size = mix(0.028, 0.095, pow(identity, 7.0));
    float core = 1.0 - smoothstep(size * 0.18, size, distanceToStar);
    float halo = exp(-distanceToStar * 23.0) * 0.15;
    float cross = (
      exp(-abs(delta.x) / max(size * 0.18, 0.002))
      + exp(-abs(delta.y) / max(size * 0.18, 0.002))
    ) * exp(-distanceToStar / max(size * 3.8, 0.02));
    cross *= smoothstep(0.986, 1.0, identity) * 0.34;

    float twinkle = 0.76 + 0.24 * sin(time * (0.7 + identity) + identity * 46.0);
    vec3 coolStar = vec3(0.48, 0.7, 1.0);
    vec3 warmStar = vec3(1.0, 0.77, 0.53);
    vec3 starColor = mix(coolStar, warmStar, hash21(cell + seed + 17.0) * 0.24);

    return starColor * visibility * (core + halo + cross) * twinkle;
  }

  void main() {
    float shortestSide = max(min(u_resolution.x, u_resolution.y), 1.0);
    vec2 originalPoint = (2.0 * gl_FragCoord.xy - u_resolution.xy) / shortestSide;
    vec2 pointer = (2.0 * u_pointer - u_resolution.xy) / shortestSide;
    float time = u_time * 0.12;

    vec2 pointerDelta = originalPoint - pointer;
    float pointerDistance = length(pointerDelta);
    float pointerMask = exp(-pointerDistance * pointerDistance * 4.2) * u_pointer_strength;
    vec2 pointerDirection = pointerDelta / max(pointerDistance, 0.07);

    vec2 point = originalPoint;
    point -= pointerDirection * 0.0065 * pointerMask / (0.34 + pointerDistance);

    vec2 rippleCenterPixel = u_galaxy_rect.xy
      + u_galaxy_rect.zw * vec2(0.57, 0.495);
    vec2 rippleCenter = (2.0 * rippleCenterPixel - u_resolution.xy) / shortestSide;
    vec2 gravityDelta = point - rippleCenter;
    float gravityDistance = length(gravityDelta * vec2(0.9, 1.06));
    vec2 gravityDirection = gravityDelta / max(length(gravityDelta), 0.08);

    float wave = sin(gravityDistance * 24.0 - time * 1.75);
    float spaceBend = wave * exp(-gravityDistance * 1.35) * 0.0065;
    vec2 lensedPoint = point - gravityDirection * spaceBend;
    lensedPoint -= gravityDirection
      * exp(-gravityDistance * gravityDistance * 5.8)
      * 0.009;

    vec2 lensedPixel = (lensedPoint * shortestSide + u_resolution.xy) * 0.5;
    vec2 galaxyUv = (lensedPixel - u_galaxy_rect.xy) / u_galaxy_rect.zw;
    float insideGalaxy = step(0.0, galaxyUv.x)
      * step(galaxyUv.x, 1.0)
      * step(0.0, galaxyUv.y)
      * step(galaxyUv.y, 1.0);
    float sourceX = 0.5 + (galaxyUv.x - 0.5) * 0.9515;
    vec2 galaxySourceUv = vec2(1.0 - sourceX, galaxyUv.y);
    vec3 galaxy = texture2D(u_galaxy, clamp(galaxySourceUv, 0.0, 1.0)).rgb;
    galaxy = max((galaxy - 0.5) * 1.08 + 0.5, 0.0);
    float galaxyLuminance = dot(galaxy, vec3(0.2126, 0.7152, 0.0722));
    galaxy = mix(vec3(galaxyLuminance), galaxy, 0.9);
    galaxy *= insideGalaxy * 0.54;

    vec3 stars = vec3(0.0);
    stars += starLayer(lensedPoint, 17.0, 2.4, time) * 0.52;
    stars += starLayer(lensedPoint, 31.0, 7.8, time) * 0.72;
    stars += starLayer(lensedPoint, 53.0, 14.6, time) * 0.46;

    float rippleLine = pow(0.5 + 0.5 * wave, 18.0);
    rippleLine *= exp(-gravityDistance * 1.15)
      * smoothstep(0.12, 0.34, gravityDistance);
    float rippleGlow = exp(-pow(abs(wave), 2.0) * 34.0)
      * exp(-gravityDistance * 1.6) * 0.22;

    float pointerRipple = pow(
      0.5 + 0.5 * sin(pointerDistance * 33.0 - time * 2.1),
      18.0
    ) * exp(-pointerDistance * 4.4) * u_pointer_strength;

    vec3 midnight = vec3(0.006, 0.012, 0.036);
    vec3 electricBlue = vec3(0.12, 0.43, 1.0);
    vec3 cyan = vec3(0.14, 0.74, 0.91);

    vec3 color = midnight;
    color += galaxy;
    color += stars;
    color += electricBlue * rippleLine * 0.045;
    color += cyan * rippleGlow * 0.035;
    color += cyan * pointerRipple * 0.012;

    float leftReadingMask = mix(0.62, 1.0, smoothstep(-1.35, -0.12, originalPoint.x));
    float vignette = 1.0 - smoothstep(0.62, 2.05, length(originalPoint * vec2(0.72, 1.0)));
    color *= leftReadingMask * (0.66 + 0.34 * vignette);

    float grain = (hash21(gl_FragCoord.xy + floor(u_time * 18.0)) - 0.5) * 0.007;
    color += grain;

    gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
  }
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const details = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(details || 'Unable to compile background shader.');
  }

  return shader;
}

function createProgram(gl) {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
  const program = gl.createProgram();

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const details = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(details || 'Unable to link background shader.');
  }

  return program;
}

export function initShaderBackground(canvas, reducedMotionQuery) {
  if (!canvas) return;

  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: false,
    depth: false,
    powerPreference: 'high-performance',
    premultipliedAlpha: false,
    stencil: false,
  });

  if (!gl) {
    canvas.hidden = true;
    return;
  }

  let program;
  try {
    program = createProgram(gl);
  } catch (error) {
    console.warn('Local DSH shader background unavailable:', error);
    canvas.hidden = true;
    return;
  }

  const positionLocation = gl.getAttribLocation(program, 'a_position');
  const resolutionLocation = gl.getUniformLocation(program, 'u_resolution');
  const timeLocation = gl.getUniformLocation(program, 'u_time');
  const pointerLocation = gl.getUniformLocation(program, 'u_pointer');
  const pointerStrengthLocation = gl.getUniformLocation(program, 'u_pointer_strength');
  const galaxyLocation = gl.getUniformLocation(program, 'u_galaxy');
  const galaxyRectLocation = gl.getUniformLocation(program, 'u_galaxy_rect');
  const positionBuffer = gl.createBuffer();
  const galaxyTexture = gl.createTexture();
  const pageShell = canvas.closest('.page-shell');

  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1, -1,
    3, -1,
    -1, 3,
  ]), gl.STATIC_DRAW);
  gl.useProgram(program);
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, galaxyTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([0, 0, 0, 255]),
  );
  gl.uniform1i(galaxyLocation, 0);

  const finePointer = window.matchMedia('(pointer: fine)');
  const pointerTarget = {
    x: window.innerWidth * 0.68,
    y: window.innerHeight * 0.44,
  };
  const pointerCurrent = { ...pointerTarget };
  let pixelRatio = 1;
  let frameId;
  let lastFrameTime = -Infinity;
  let reducedMotion = reducedMotionQuery.matches;
  let textureReady = false;

  const galaxyImage = new Image();
  galaxyImage.decoding = 'async';
  galaxyImage.addEventListener('load', () => {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, galaxyTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      galaxyImage,
    );
    textureReady = true;
    lastFrameTime = -Infinity;
    if (reducedMotion) draw(12000);
  });
  galaxyImage.src = '/assets/NGC4535.jpg';

  function getGalaxyRect() {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const size = Math.max(viewportWidth, viewportHeight);
    const left = (viewportWidth - size) * 0.5;
    const top = (viewportHeight - size) * 0.5;

    return {
      x: left * pixelRatio,
      y: (viewportHeight - top - size) * pixelRatio,
      width: size * pixelRatio,
      height: size * pixelRatio,
    };
  }

  function resize() {
    const ratioLimit = window.innerWidth < 700 ? 1.15 : 1.55;
    pixelRatio = Math.min(window.devicePixelRatio || 1, ratioLimit);
    const width = Math.max(1, Math.floor(window.innerWidth * pixelRatio));
    const height = Math.max(1, Math.floor(window.innerHeight * pixelRatio));

    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
  }

  function draw(timestamp) {
    resize();
    if (!textureReady) return;
    const pointerResponse = finePointer.matches ? 1 : 0.18;
    pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * pointerResponse;
    pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * pointerResponse;
    const galaxyRect = getGalaxyRect();

    gl.uniform2f(resolutionLocation, canvas.width, canvas.height);
    gl.uniform1f(timeLocation, timestamp * 0.001);
    gl.uniform2f(
      pointerLocation,
      pointerCurrent.x * pixelRatio,
      (window.innerHeight - pointerCurrent.y) * pixelRatio,
    );
    gl.uniform1f(pointerStrengthLocation, reducedMotion ? 0 : (finePointer.matches ? 1 : 0.28));
    gl.uniform4f(
      galaxyRectLocation,
      galaxyRect.x,
      galaxyRect.y,
      galaxyRect.width,
      galaxyRect.height,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.classList.add('is-ready');
    pageShell?.classList.add('shader-texture-ready');
  }

  function render(timestamp) {
    if (timestamp - lastFrameTime >= 30) {
      lastFrameTime = timestamp;
      draw(timestamp);
    }
    frameId = requestAnimationFrame(render);
  }

  function restart() {
    cancelAnimationFrame(frameId);
    reducedMotion = reducedMotionQuery.matches;

    if (reducedMotion) {
      draw(12000);
      return;
    }

    lastFrameTime = -Infinity;
    frameId = requestAnimationFrame(render);
  }

  window.addEventListener('pointermove', (event) => {
    pointerTarget.x = event.clientX;
    pointerTarget.y = event.clientY;
  }, { passive: true });

  window.addEventListener('resize', () => {
    resize();
    if (reducedMotion) draw(12000);
  }, { passive: true });

  if (typeof reducedMotionQuery.addEventListener === 'function') {
    reducedMotionQuery.addEventListener('change', restart);
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    cancelAnimationFrame(frameId);
    canvas.classList.remove('is-ready');
    pageShell?.classList.remove('shader-texture-ready');
  });

  restart();
}
