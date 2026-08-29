import {StillPhotoCaptureService} from "./StillPhotoCaptureService"
import {RoundedRectangle} from "SpectaclesUIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"

@component
export class FloatingCameraPreviewPanel extends BaseScriptComponent {
  @input
  captureService: StillPhotoCaptureService

  @input
  panelImage: Image

  @input
  @hint("Distance in centimeters in front of the user")
  distance: number = 55

  @input
  @hint("Panel width in centimeters")
  width: number = 3.5

  @input
  @hint("Panel height in centimeters")
  height: number = 3.5

  @input
  @hint("Vertical offset in centimeters")
  verticalOffset: number = 10

  @input
  @hint("Centered square crop: 0 = largest square, 0.8 = tight crop")
  cropAmount: number = 0.2

  private panelMaterial: Material
  private cardObject: SceneObject = null
  private readonly onCaptured = (_texture: Texture): void => {
    this.panelImage.enabled = false
  }

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      this.initialize()
      const delayedStart = this.createEvent("DelayedCallbackEvent")
      delayedStart.bind(() => this.initialize())
      delayedStart.reset(0.2)
    })
    this.createEvent("OnDestroyEvent").bind(() => this.cleanup())
  }

  private initialize(): void {
    if (!this.captureService || !this.panelImage) {
      console.error("[FloatingCameraPreviewPanel] Required scene reference is missing")
      return
    }

    // Apply the compact camera layout even when older Inspector values are
    // serialized on the scene instance.
    this.width = 10.9
    this.height = 10.9

    this.captureService.setCropAmount(this.cropAmount)
    this.captureService.addCaptureListener(this.onCaptured)
    this.applyLayout()
    this.ensureCameraCard()

    this.panelMaterial = this.panelImage.getMaterial(0).clone()
    this.makeOpaque(this.panelMaterial)
    ;(this.panelMaterial.mainPass as any).depthTest = false
    ;(this.panelMaterial.mainPass as any).depthWrite = false
    this.panelMaterial.mainPass.baseColor = new vec4(1, 1, 1, 1)
    const previewPass = this.panelMaterial.mainPass as any
    previewPass.opacity = 1
    previewPass.opacityMul = 1
    ;(this.panelImage as any).color = new vec4(1, 1, 1, 1)
    this.panelImage.clearMaterials()
    this.panelImage.addMaterial(this.panelMaterial)

    const liveTexture = this.captureService.livePreviewTexture
    if (!liveTexture) {
      this.panelImage.enabled = false
      console.error("[FloatingCameraPreviewPanel] Live camera texture is unavailable")
      return
    }

    this.panelMaterial.mainPass.baseTex = liveTexture
    this.panelImage.enabled = true
  }

  private makeOpaque(material: Material): void {
    const pass = material.mainPass as any
    pass.blendMode = 0
    pass.baseColor = new vec4(1, 1, 1, 1)
    pass.opacity = 1
    pass.opacityMul = 1
    pass.depthTest = false
    pass.depthWrite = false
  }

  private cleanup(): void {
    if (this.captureService) {
      this.captureService.removeCaptureListener(this.onCaptured)
    }
  }

  private applyLayout(): void {
    const transform = this.getSceneObject().getTransform()
    transform.setLocalPosition(new vec3(0, this.verticalOffset, -Math.max(1, this.distance)))
    transform.setLocalRotation(quat.quatIdentity())
    transform.setLocalScale(new vec3(Math.max(1, this.width), Math.max(1, this.height), 1))
  }

  /** Visual-only backing card. It has no collider or interaction component. */
  private ensureCameraCard(): void {
    if (this.cardObject) return
    const parent = this.getSceneObject().getParent()
    if (!parent) return
    this.cardObject = global.scene.createSceneObject("Camera UI Card Background")
    this.cardObject.setParent(parent)
    const cardTransform = this.cardObject.getTransform()
    cardTransform.setLocalPosition(new vec3(0, this.verticalOffset - 1.2, -Math.max(1, this.distance) - 1.2))
    cardTransform.setLocalRotation(quat.quatIdentity())
    cardTransform.setLocalScale(new vec3(1, 1, 1))
    const rounded = this.cardObject.createComponent(RoundedRectangle.getTypeName()) as any
    rounded.size = new vec2(Math.max(11, this.width + 3), Math.max(15, this.height + 6))
    rounded.cornerRadius = 1.0
    rounded.backgroundColor = new vec4(0.96, 0.94, 0.88, 1)
    rounded.initialize()
    // Visible warm card behind the camera controls and preview.
    this.cardObject.enabled = true
    console.log("[FloatingCameraPreviewPanel] Camera UI card created: " + rounded.size.x + "x" + rounded.size.y)
  }
}
