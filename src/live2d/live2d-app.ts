import { CubismDefaultParameterId } from './framework/cubismdefaultparameterid';
import { CubismModelSettingJson } from './framework/cubismmodelsettingjson';
import {
  BreathParameterData,
  CubismBreath,
} from './framework/effect/cubismbreath';
import { CubismEyeBlink } from './framework/effect/cubismeyeblink';
import { ICubismModelSetting } from './framework/icubismmodelsetting';
import { CubismIdHandle } from './framework/id/cubismid';
import {
  CubismFramework,
  LogLevel,
  Option,
} from './framework/live2dcubismframework';
import { CubismMatrix44 } from './framework/math/cubismmatrix44';
import { CubismViewMatrix } from './framework/math/cubismviewmatrix';
import { CubismUserModel } from './framework/model/cubismusermodel';
import { ACubismMotion } from './framework/motion/acubismmotion';
import { CubismExpressionMotion } from './framework/motion/cubismexpressionmotion';
import { CubismMotion } from './framework/motion/cubismmotion';
import { csmMap } from './framework/type/csmmap';
import { csmVector } from './framework/type/csmvector';

export const LIVE2D_CORE_SRC = '/live2d/live2dcubismcore.min.js';
export const LIVE2D_RESOURCES_PATH = '/live2d/Resources/';

const MotionGroupIdle = 'Idle';
const MotionGroupTapBody = 'TapBody';

const PriorityIdle = 1;
const PriorityNormal = 2;

const ViewLogicalLeft = -1.0;
const ViewLogicalRight = 1.0;

// `setRenderState` takes a non-nullable WebGLFramebuffer type; null means
// "render to the canvas" for the WebGL backend.
const DEFAULT_FRAMEBUFFER = null as unknown as WebGLFramebuffer;

let cubismCorePromise: Promise<void> | null = null;

/** Loads live2dcubismcore.min.js once so the `Live2DCubismCore` global exists. */
export function loadCubismCore(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Live2D requires a browser environment'));
  }
  if ((window as { Live2DCubismCore?: unknown }).Live2DCubismCore) {
    return Promise.resolve();
  }
  if (!cubismCorePromise) {
    cubismCorePromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = LIVE2D_CORE_SRC;
      script.onload = () => resolve();
      script.onerror = () =>
        reject(new Error(`Failed to load ${LIVE2D_CORE_SRC}`));
      document.head.appendChild(script);
    });
  }
  return cubismCorePromise;
}

function ensureCubismFramework(): void {
  if (CubismFramework.isStarted()) {
    return;
  }
  const option = new Option();
  option.logFunction = (message: string) => console.log(`[Live2D] ${message}`);
  option.loggingLevel = LogLevel.LogLevel_Verbose;
  CubismFramework.startUp(option);
  CubismFramework.initialize();
}

async function fetchArrayBuffer(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return response.arrayBuffer();
}

function loadTexture(
  gl: WebGLRenderingContext,
  path: string,
  usePremultiply: boolean
): Promise<WebGLTexture> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const texture = gl.createTexture();
      if (!texture) {
        reject(new Error('Failed to create WebGL texture'));
        return;
      }
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        gl.LINEAR_MIPMAP_LINEAR
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (usePremultiply) {
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, null);
      resolve(texture);
    };
    img.onerror = () => reject(new Error(`Failed to load texture: ${path}`));
    img.src = path;
  });
}

/** A single Live2D model: assets, effects, motions and rendering. */
export class Live2DModel extends CubismUserModel {
  private _modelHomeDir = '';
  private _modelSetting: ICubismModelSetting | null = null;
  private _motions = new csmMap<string, CubismMotion>();
  private _expressions = new csmMap<string, ACubismMotion>();
  private _eyeBlinkIds = new csmVector<CubismIdHandle>();
  private _lipSyncIds = new csmVector<CubismIdHandle>();
  private _idParamAngleX: CubismIdHandle;
  private _idParamAngleY: CubismIdHandle;
  private _idParamAngleZ: CubismIdHandle;
  private _idParamBodyAngleX: CubismIdHandle;
  private _idParamEyeBallX: CubismIdHandle;
  private _idParamEyeBallY: CubismIdHandle;
  private _lipSyncValue = 0;
  private _ready = false;

  constructor() {
    super();
    const idManager = CubismFramework.getIdManager();
    this._idParamAngleX = idManager.getId(CubismDefaultParameterId.ParamAngleX);
    this._idParamAngleY = idManager.getId(CubismDefaultParameterId.ParamAngleY);
    this._idParamAngleZ = idManager.getId(CubismDefaultParameterId.ParamAngleZ);
    this._idParamBodyAngleX = idManager.getId(
      CubismDefaultParameterId.ParamBodyAngleX
    );
    this._idParamEyeBallX = idManager.getId(
      CubismDefaultParameterId.ParamEyeBallX
    );
    this._idParamEyeBallY = idManager.getId(
      CubismDefaultParameterId.ParamEyeBallY
    );
  }

  async loadFromJson(
    dir: string,
    modelJsonFileName: string,
    gl: WebGLRenderingContext
  ): Promise<void> {
    this._modelHomeDir = dir;
    const settingBuffer = await fetchArrayBuffer(dir + modelJsonFileName);
    this._modelSetting = new CubismModelSettingJson(
      settingBuffer,
      settingBuffer.byteLength
    );

    const mocBuffer = await fetchArrayBuffer(
      dir + this._modelSetting.getModelFileName()
    );
    this.loadModel(mocBuffer, true);

    // 表情
    const expressionCount = this._modelSetting.getExpressionCount();
    for (let i = 0; i < expressionCount; i++) {
      const name = this._modelSetting.getExpressionName(i);
      const buffer = await fetchArrayBuffer(
        dir + this._modelSetting.getExpressionFileName(i)
      );
      const motion = CubismExpressionMotion.create(buffer, buffer.byteLength);
      this._expressions.setValue(name, motion);
    }

    // 物理演算
    const physicsFileName = this._modelSetting.getPhysicsFileName();
    if (physicsFileName) {
      const buffer = await fetchArrayBuffer(dir + physicsFileName);
      this.loadPhysics(buffer, buffer.byteLength);
    }

    // ポーズ
    const poseFileName = this._modelSetting.getPoseFileName();
    if (poseFileName) {
      const buffer = await fetchArrayBuffer(dir + poseFileName);
      this.loadPose(buffer, buffer.byteLength);
    }

    // ユーザーデータ
    const userDataFileName = this._modelSetting.getUserDataFile();
    if (userDataFileName) {
      const buffer = await fetchArrayBuffer(dir + userDataFileName);
      this.loadUserData(buffer, buffer.byteLength);
    }

    this.setupEyeBlink();
    this.setupBreath();
    this.setupLayout();

    // レンダラ生成・テクスチャ読み込み
    this.createRenderer(1);
    this.getRenderer().startUp(gl);

    const textureCount = this._modelSetting.getTextureCount();
    const usePremultiply = true;
    this.getRenderer().setIsPremultipliedAlpha(usePremultiply);
    for (let i = 0; i < textureCount; i++) {
      const fileName = this._modelSetting.getTextureFileName(i);
      if (!fileName) continue;
      const texture = await loadTexture(
        gl,
        this._modelHomeDir + fileName,
        usePremultiply
      );
      this.getRenderer().bindTexture(i, texture);
    }

    this._ready = true;
  }

  isReady(): boolean {
    return this._ready;
  }

  private setupEyeBlink(): void {
    if (!this._modelSetting) return;
    const count = this._modelSetting.getEyeBlinkParameterCount();
    for (let i = 0; i < count; i++) {
      this._eyeBlinkIds.pushBack(this._modelSetting.getEyeBlinkParameterId(i));
    }
    this._eyeBlink = CubismEyeBlink.create(this._modelSetting);
  }

  private setupBreath(): void {
    this._breath = CubismBreath.create();
    const breathParameters = new csmVector<BreathParameterData>();
    breathParameters.pushBack(
      new BreathParameterData(this._idParamAngleX, 0.0, 15.0, 6.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(this._idParamAngleY, 0.0, 8.0, 3.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(this._idParamAngleZ, 0.0, 10.0, 5.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(this._idParamBodyAngleX, 0.0, 4.0, 15.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(
        CubismFramework.getIdManager().getId('ParamBreath'),
        0.5,
        0.5,
        3.2345,
        1.0
      )
    );
    this._breath.setParameters(breathParameters);
  }

  private setupLayout(): void {
    if (!this._modelSetting) return;
    const layout = new csmMap<string, number>();
    if (this._modelSetting.getLayoutMap(layout)) {
      this._modelMatrix.setupFromLayout(layout);
    }
    const lipSyncCount = this._modelSetting.getLipSyncParameterCount();
    for (let i = 0; i < lipSyncCount; i++) {
      this._lipSyncIds.pushBack(this._modelSetting.getLipSyncParameterId(i));
    }
  }

  /** リップシンクの音量入力 (0.0 - 1.0)。リアルタイム音声連動用。 */
  setLipSyncValue(value: number): void {
    this._lipSyncValue = value;
  }

  updateModel(deltaTimeSeconds: number): void {
    if (!this._ready || !this._model) return;

    this._dragManager.update(deltaTimeSeconds);
    const dragX = this._dragManager.getX();
    const dragY = this._dragManager.getY();

    let motionUpdated = false;

    this._model.loadParameters();
    if (this._motionManager.isFinished()) {
      this.startRandomMotion(MotionGroupIdle, PriorityIdle);
    } else {
      motionUpdated = this._motionManager.updateMotion(
        this._model,
        deltaTimeSeconds
      );
    }
    this._model.saveParameters();

    if (!motionUpdated && this._eyeBlink != null) {
      this._eyeBlink.updateParameters(this._model, deltaTimeSeconds);
    }

    if (this._expressionManager != null) {
      this._expressionManager.updateMotion(this._model, deltaTimeSeconds);
    }

    this._model.addParameterValueById(this._idParamAngleX, dragX * 30);
    this._model.addParameterValueById(this._idParamAngleY, dragY * 30);
    this._model.addParameterValueById(
      this._idParamAngleZ,
      dragX * dragY * -30
    );
    this._model.addParameterValueById(this._idParamBodyAngleX, dragX * 10);
    this._model.addParameterValueById(this._idParamEyeBallX, dragX);
    this._model.addParameterValueById(this._idParamEyeBallY, dragY);

    if (this._breath != null) {
      this._breath.updateParameters(this._model, deltaTimeSeconds);
    }
    if (this._physics != null) {
      this._physics.evaluate(this._model, deltaTimeSeconds);
    }
    if (this._lipSyncValue > 0) {
      for (let i = 0; i < this._lipSyncIds.getSize(); ++i) {
        this._model.addParameterValueById(
          this._lipSyncIds.at(i),
          this._lipSyncValue,
          0.8
        );
      }
    }
    if (this._pose != null) {
      this._pose.updateParameters(this._model, deltaTimeSeconds);
    }

    this._model.update();
  }

  draw(projection: CubismMatrix44, viewport: number[]): void {
    if (!this._ready || !this._model) return;
    projection.multiplyByMatrix(this._modelMatrix);
    const renderer = this.getRenderer();
    renderer.setMvpMatrix(projection);
    renderer.setRenderState(DEFAULT_FRAMEBUFFER, viewport);
    renderer.drawModel();
  }

  /** モーション再生 (group, index)。未取得ならフェッチしてから再生する。 */
  async startMotion(
    group: string,
    index: number,
    priority: number
  ): Promise<number> {
    if (!this._modelSetting) return -1;
    const count = this._modelSetting.getMotionCount(group);
    if (index < 0 || index >= count) return -1;
    // フェッチ中の多重キューイングを防ぐため先に優先度を予約する
    if (!this._motionManager.reserveMotion(priority)) return -1;

    const key = `${group}_${index}`;
    let motion: CubismMotion | null;
    try {
      motion = this._motions.getValue(key);
      if (motion == null) {
        const path =
          this._modelHomeDir +
          this._modelSetting.getMotionFileName(group, index);
        const buffer = await fetchArrayBuffer(path);
        motion = CubismMotion.create(buffer, buffer.byteLength);
        if (motion == null) throw new Error(`Invalid motion: ${path}`);

        const fadeIn = this._modelSetting.getMotionFadeInTimeValue(
          group,
          index
        );
        const fadeOut = this._modelSetting.getMotionFadeOutTimeValue(
          group,
          index
        );
        if (fadeIn >= 0) motion.setFadeInTime(fadeIn);
        if (fadeOut >= 0) motion.setFadeOutTime(fadeOut);
        motion.setEffectIds(this._eyeBlinkIds, this._lipSyncIds);
        this._motions.setValue(key, motion);
      }
    } catch (e) {
      this._motionManager.setReservePriority(0);
      throw e;
    }

    // モーションは _motions にキャッシュして再利用するため autoDelete は false
    return this._motionManager.startMotionPriority(motion, false, priority);
  }

  startRandomMotion(group: string, priority: number): void {
    if (!this._modelSetting) return;
    const count = this._modelSetting.getMotionCount(group);
    if (count <= 0) return;
    const index = Math.floor(Math.random() * count);
    void this.startMotion(group, index, priority);
  }

  setExpression(expressionId: string): void {
    const motion = this._expressions.getValue(expressionId);
    if (motion != null) {
      this._expressionManager.startMotion(
        motion as CubismExpressionMotion,
        false
      );
    }
  }

  /** タップされたときのヒット判定→TapBody モーション */
  onTap(viewX: number, viewY: number): void {
    if (!this._modelSetting) return;
    const count = this._modelSetting.getHitAreasCount();
    for (let i = 0; i < count; i++) {
      const drawId = this._modelSetting.getHitAreaId(i);
      if (this.isHit(drawId, viewX, viewY)) {
        this.startRandomMotion(MotionGroupTapBody, PriorityNormal);
        return;
      }
    }
  }

  release(): void {
    super.release();
    this._motions.clear();
    this._expressions.clear();
    this._ready = false;
  }
}

/** Owns the canvas, GL context, view matrices and the render loop. */
export class Live2DApp {
  private _canvas: HTMLCanvasElement;
  private _gl: WebGLRenderingContext | null = null;
  private _model: Live2DModel | null = null;
  private _viewMatrix = new CubismViewMatrix();
  private _deviceToScreen = new CubismMatrix44();
  private _rafId = 0;
  private _lastTime = 0;
  private _running = false;
  private _disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this._canvas = canvas;
  }

  async initialize(modelDir: string, modelJsonFileName: string): Promise<void> {
    await loadCubismCore();
    ensureCubismFramework();

    const gl = this._canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
    });
    if (!gl) {
      throw new Error('WebGL is not supported in this browser');
    }
    this._gl = gl;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    this.resize();
    this._model = new Live2DModel();
    await this._model.loadFromJson(modelDir, modelJsonFileName, gl);
  }

  /** CSS ピクセルサイズに合わせてキャンバスと view 行列を更新する。 */
  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = this._canvas.clientWidth;
    const cssHeight = this._canvas.clientHeight;
    const width = Math.round(cssWidth * dpr);
    const height = Math.round(cssHeight * dpr);
    if (width <= 0 || height <= 0) return;
    if (this._canvas.width !== width) this._canvas.width = width;
    if (this._canvas.height !== height) this._canvas.height = height;

    const ratio = width / height;
    const left = -ratio;
    const right = ratio;
    const bottom = ViewLogicalLeft;
    const top = ViewLogicalRight;

    this._viewMatrix.setScreenRect(left, right, bottom, top);

    this._deviceToScreen.loadIdentity();
    if (width > height) {
      const screenW = Math.abs(right - left);
      this._deviceToScreen.scaleRelative(screenW / width, -screenW / width);
    } else {
      const screenH = Math.abs(top - bottom);
      this._deviceToScreen.scaleRelative(screenH / height, -screenH / height);
    }
    this._deviceToScreen.translateRelative(-width * 0.5, -height * 0.5);
  }

  start(): void {
    if (this._running) return;
    this._running = true;
    this._lastTime = performance.now();
    const frame = (now: number) => {
      if (!this._running) return;
      const dt = Math.min((now - this._lastTime) / 1000, 0.1);
      this._lastTime = now;
      this.render(dt);
      this._rafId = requestAnimationFrame(frame);
    };
    this._rafId = requestAnimationFrame(frame);
  }

  private render(deltaTime: number): void {
    const gl = this._gl;
    const model = this._model;
    if (!gl || !model) return;

    // SDK のマスク描画が clearColor を (1,1,1,1) に変更したままにするため毎フレーム再設定
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!model.isReady()) return;

    const width = this._canvas.width;
    const height = this._canvas.height;
    const projection = new CubismMatrix44();

    if (model.getModel().getCanvasWidth() > 1.0 && width < height) {
      model.getModelMatrix().setWidth(2.0);
      projection.scale(1.0, width / height);
    } else {
      projection.scale(height / width, 1.0);
    }
    projection.multiplyByMatrix(this._viewMatrix);

    model.updateModel(deltaTime);
    model.draw(projection, [0, 0, width, height]);
  }

  /** CSS 座標 (pointer event 由来) を view 座標に変換してドラッグ状態を更新する。 */
  onDrag(cssX: number, cssY: number): void {
    const dpr = window.devicePixelRatio || 1;
    const screenX = this._deviceToScreen.transformX(cssX * dpr);
    const screenY = this._deviceToScreen.transformY(cssY * dpr);
    this._model?.setDragging(
      this._viewMatrix.invertTransformX(screenX),
      this._viewMatrix.invertTransformY(screenY)
    );
  }

  onTap(cssX: number, cssY: number): void {
    const dpr = window.devicePixelRatio || 1;
    const screenX = this._deviceToScreen.transformX(cssX * dpr);
    const screenY = this._deviceToScreen.transformY(cssY * dpr);
    this._model?.onTap(
      this._viewMatrix.invertTransformX(screenX),
      this._viewMatrix.invertTransformY(screenY)
    );
  }

  /** リップシンク音量 (0.0-1.0) をモデルへ渡す。 */
  setLipSync(value: number): void {
    this._model?.setLipSyncValue(value);
  }

  getModel(): Live2DModel | null {
    return this._model;
  }

  stop(): void {
    this._running = false;
    cancelAnimationFrame(this._rafId);
  }

  dispose(): void {
    this.stop();
    if (this._disposed) return;
    this._disposed = true;
    this._model?.release();
    this._model = null;
    if (this._gl) {
      const loseContext = this._gl.getExtension('WEBGL_lose_context');
      loseContext?.loseContext();
      this._gl = null;
    }
  }
}
