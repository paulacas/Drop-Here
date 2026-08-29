import {Interactable} from "SpectaclesInteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {StillPhotoCaptureService} from "./StillPhotoCaptureService"
import WorldCameraFinderProvider from "SpectaclesInteractionKit.lspkg/Providers/CameraProvider/WorldCameraFinderProvider"
import {InteractionManager} from "SpectaclesInteractionKit.lspkg/Core/InteractionManager/InteractionManager"
import {RoundedRectangle} from "SpectaclesUIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"

/** Position a reaction bar directly below its photo/frame in Drop-local space. */
function positionReactionPanel(anchor: SceneObject, panel: SceneObject): void {
  if (!anchor || !panel || !anchor.getParent()) return
  const anchorScale = anchor.getTransform().getLocalScale()
  const panelScale = panel.getTransform().getLocalScale()
  // Remote frames reserve an additional lower strip for the metadata line;
  // use that real extent when placing their reaction bar.  The local Drop
  // keeps the original frame proportion and therefore its previous offset.
  const isRemoteDrop = (anchor.name || "").indexOf("Nearby Supabase Drop") >= 0
  const frameHalfHeight = Math.abs(anchorScale.y) * (isRemoteDrop ? 0.70 : 0.56)
  const panelHalfHeight = Math.abs(panelScale.y) * 0.235
  const gap = Math.max(0.08, Math.max(Math.abs(anchorScale.x), Math.abs(anchorScale.y)) * 0.02)
  const y = -(frameHalfHeight + panelHalfHeight + gap)
  panel.getTransform().setLocalPosition(new vec3(0, y, -0.8))
  panel.getTransform().setLocalRotation(quat.quatIdentity())
  console.log("[ReactionUI] panel below photo=" + anchor.name + " y=" + y)
}

@component
export class StillPhotoCaptureTest extends BaseScriptComponent {
  @input
  captureService: StillPhotoCaptureService

  @input
  capturedImage: Image

  @allowUndefined @input
  heartReactionTexture: Texture
  @allowUndefined @input
  laughReactionTexture: Texture
  @allowUndefined @input
  surpriseReactionTexture: Texture

  // Optional review controls are discovered by name when present, so older
  // scene instances do not fail input validation when they are not assigned.
  private confirmButton: SceneObject = null
  private retryButton: SceneObject = null
  private livePreviewPanel: SceneObject = null

  private interactable: Interactable
  private displayMaterial: Material
  private confirmInteractable: Interactable
  private retryInteractable: Interactable
  private readonly photoScale = 0.5
  private polaroidFrame: SceneObject = null
  private localDropWorldRoot: SceneObject = null
  private reactionButtons: SceneObject[] = []
  private reactionPanels: Map<SceneObject, SceneObject[]> = new Map()
  private reactionPanelRoots: Map<SceneObject, SceneObject> = new Map()
  private reactionBadges: Map<SceneObject, SceneObject> = new Map()
  /** Metadata label owned by each Drop root, so it scales with the selected card. */
  private dropInfoObjects: Map<SceneObject, SceneObject> = new Map()
  /** A Drop accepts at most one reaction for this session. */
  private reactedDrops: Set<SceneObject> = new Set()
  private reviewButtonsCreated = false
  private capturedTexture: Texture = null
  private remoteTextures: Texture[] = []
  private pendingRemoteDrops: any[] = []
  private remoteWorldRoot: SceneObject = null
  private remoteDropContainers: SceneObject[] = []
  private capturedWorldPosition: vec3 = null
  private capturedWorldRotation: quat = null
  private enlargedDrop: SceneObject = null
  private enlargedDropScale: vec3 = null
  private selectedDrop: SceneObject = null
  private enlargedFrame: SceneObject = null
  private enlargedFrameScale: vec3 = null
  private enlargedInfo: SceneObject = null
  private enlargedInfoScale: vec3 = null
  private enlargedInfoPosition: vec3 = null
  private firstDropMessageRoot: SceneObject = null
  // Visual-only capture feedback. This is created lazily so it uses the
  // already-laid-out live preview transform and never participates in input.
  private captureFlashObject: SceneObject = null
  private captureFlashHideEvent: any = null

  onAwake(): void {
    ;(globalThis as any).__spawnNearbyDrop = (texture: Texture, index: number, dropId: string, counts: any, total: number, distanceMeters?: number, createdAt?: string) => this.spawnNearbyDrop(texture, index, dropId, counts, total, distanceMeters, createdAt)
    ;(globalThis as any).__showFirstDropMessage = () => this.showFirstDropMessage()
    this.interactable = this.sceneObject.getComponent(Interactable.getTypeName()) as Interactable
    if (!this.interactable) {
      this.interactable = this.sceneObject.createComponent(Interactable.getTypeName()) as Interactable
      this.interactable.targetingMode = 3
    }

    this.createEvent("OnStartEvent").bind(() => {
      if (!this.interactable || !this.captureService || !this.capturedImage) {
        console.error("[StillPhotoCaptureTest] Required scene reference is missing")
        return
      }

      this.displayMaterial = this.capturedImage.getMaterial(0).clone()
      const pending = this.pendingRemoteDrops.splice(0)
      pending.forEach((item) => this.spawnNearbyDrop(item.texture, item.index, item.dropId, item.counts, item.total, item.distanceMeters, item.createdAt))
    this.displayMaterial.mainPass.blendMode = BlendMode.Disabled
    ;(this.displayMaterial.mainPass as any).blendMode = 0
    this.displayMaterial.mainPass.baseColor = new vec4(1, 1, 1, 1)
    const displayPass = this.displayMaterial.mainPass as any
    displayPass.opacity = 1
    displayPass.opacityMul = 1
    ;(this.capturedImage as any).color = new vec4(1, 1, 1, 1)
    // Match the live preview's square presentation exactly; the crop service
    // already supplies the centered square framing, so the result must not
    // letterbox it with Fit mode.
    this.capturedImage.stretchMode = StretchMode.Stretch
      this.capturedImage.clearMaterials()
      this.capturedImage.addMaterial(this.displayMaterial)
      this.capturedImage.enabled = false
      this.livePreviewPanel = this.findSibling("Floating Live Camera Preview")
      if (this.livePreviewPanel) this.livePreviewPanel.enabled = true

      this.confirmInteractable = this.getInteractable(this.confirmButton)
      this.retryInteractable = this.getInteractable(this.retryButton)
      // Review callbacks are installed once inside createReviewButtons().
      // Do not subscribe a second time here: duplicate trigger handlers could
      // confirm/retry twice and made DROP IT HERE appear intermittent.
      this.setReviewControls(false)
      this.createReviewButtons()
      this.applyCameraButtonVisual()
      const shutterPosition = this.sceneObject.getTransform().getLocalPosition()
      // Keep the shutter inside the compact camera card (the card is centered
      // around y=5); preserve x/z and only correct the visual vertical layout.
      this.sceneObject.getTransform().setLocalPosition(new vec3(shutterPosition.x, -2, -54.5))

      const shutterScale = this.sceneObject.getTransform().getLocalScale()
      this.interactable.onTriggerStart.add(() => {
        this.sceneObject.getTransform().setLocalScale(shutterScale.uniformScale(1.2))
        const captureDelay = this.createEvent("DelayedCallbackEvent")
        captureDelay.bind(() => this.captureOnce())
        captureDelay.reset(0.15)
      })
      this.interactable.onTriggerEnd.add(() => this.sceneObject.getTransform().setLocalScale(shutterScale))
    })
  }

  private async captureOnce(): Promise<void> {
    this.interactable.enabled = false
    this.showCaptureFlash()

    try {
      const texture = await this.captureService.capture()
      this.capturedTexture = texture
      // Replace the flash with the captured frame as soon as the still texture
      // is ready. The short timer in showCaptureFlash() is only a safety net in
      // case the camera service takes longer or fails.
      this.hideCaptureFlash()
      const cameraProvider = WorldCameraFinderProvider.getInstance()
      const cameraTransform = cameraProvider.getComponent().getTransform()
      const cameraPosition = cameraTransform.getWorldPosition()
      this.capturedWorldPosition = cameraProvider.getForwardPosition(170)
      this.capturedWorldRotation = quat.lookAt(cameraPosition.sub(this.capturedWorldPosition), new vec3(0, 1, 0))
      this.displayMaterial.mainPass.baseTex = texture
      this.capturedImage.getSceneObject().enabled = true
      this.capturedImage.enabled = true
      this.capturedImage.renderOrder = 20
      if (this.livePreviewPanel) {
        this.livePreviewPanel.enabled = false
        const previewImage = this.livePreviewPanel.getComponent("Component.Image") as Image
        if (previewImage) previewImage.enabled = false
      }
      if (this.livePreviewPanel) this.livePreviewPanel.enabled = false
      // Keep the existing 22 cm square surface and reduce it proportionally.
      this.capturedImage.getSceneObject().getTransform().setLocalScale(new vec3(22 * 0.55, 22 * 0.55, 1))
      const photoPosition = this.capturedImage.getSceneObject().getTransform().getLocalPosition()
      this.capturedImage.getSceneObject().getTransform().setLocalPosition(new vec3(photoPosition.x, photoPosition.y + 1, photoPosition.z))
      this.setReviewControls(true)
      this.sceneObject.enabled = false
      console.log("[StillPhotoCaptureTest] Captured image displayed")
    } catch (error) {
      this.hideCaptureFlash()
      console.warn("[StillPhotoCaptureTest] Still image capture failed: " + error)
    } finally {
      this.hideCaptureFlash()
      this.interactable.enabled = true
    }
  }

  /**
   * Shows a brief white flash over the live camera image. It is deliberately
   * a separate visual-only RoundedRectangle: no collider, Interactable, or
   * camera/capture state is changed.
   */
  private showCaptureFlash(): void {
    const preview = this.livePreviewPanel || this.findSibling("Floating Live Camera Preview")
    if (!preview || !preview.getParent()) return

    if (!this.captureFlashObject) {
      this.captureFlashObject = global.scene.createSceneObject("Camera Capture Flash")
      this.captureFlashObject.setParent(preview.getParent())
      const rounded = this.captureFlashObject.createComponent(RoundedRectangle.getTypeName()) as any
      rounded.size = new vec2(1, 1)
      rounded.cornerRadius = 0
      rounded.backgroundColor = new vec4(1, 1, 1, 1)
      rounded.renderOrder = 1000
      rounded.initialize()
      const flashVisual = rounded.renderMeshVisual as RenderMeshVisual
      if (flashVisual) {
        flashVisual.renderOrder = 1000
        ;(flashVisual as any).depthTest = false
        ;(flashVisual as any).depthWrite = false
        if (flashVisual.mainPass) {
          ;(flashVisual.mainPass as any).depthTest = false
          ;(flashVisual.mainPass as any).depthWrite = false
        }
      }
      this.captureFlashObject.enabled = false
    }

    // Match the live preview in world space so the flash stays aligned even
    // when the head-following camera card has moved since the last capture.
    const previewTransform = preview.getTransform()
    const flashTransform = this.captureFlashObject.getTransform()
    flashTransform.setWorldPosition(previewTransform.getWorldPosition())
    flashTransform.setWorldRotation(previewTransform.getWorldRotation())
    const previewScale = previewTransform.getWorldScale()
    flashTransform.setWorldScale(new vec3(Math.abs(previewScale.x), Math.abs(previewScale.y), 1))
    this.captureFlashObject.enabled = true
    console.log("[CameraFlash] white flash start")

    if (this.captureFlashHideEvent) this.captureFlashHideEvent.enabled = false
    this.captureFlashHideEvent = this.createEvent("DelayedCallbackEvent")
    this.captureFlashHideEvent.bind(() => this.hideCaptureFlash())
    // A real camera flash is intentionally brief; the captured texture is
    // shown earlier when capture() resolves.
    this.captureFlashHideEvent.reset(0.12)
  }

  private hideCaptureFlash(): void {
    if (this.captureFlashHideEvent) this.captureFlashHideEvent.enabled = false
    if (this.captureFlashObject && this.captureFlashObject.enabled) {
      this.captureFlashObject.enabled = false
      console.log("[CameraFlash] white flash end")
    }
  }

  private getInteractable(object: SceneObject): Interactable {
    return object ? object.getComponent(Interactable.getTypeName()) as Interactable : null
  }

  private findSibling(name: string): SceneObject {
    const parent = this.sceneObject.getParent()
    if (!parent) return null
    for (let i = 0; i < parent.getChildrenCount(); i++) {
      const child = parent.getChild(i)
      if (child.name === name) return child
    }
    return null
  }

  private createReviewButtons(): void {
    if (this.reviewButtonsCreated) return
    const parent = this.sceneObject.getParent()
    if (!parent) return
    const makeButton = (name: string, x: number, color: vec4, callback: () => void): SceneObject => {
      const button = parent.copySceneObject(this.sceneObject)
      button.name = name
      // Keep enabled during SIK registration; registering a disabled clone
      // leaves its collider unmapped. It is hidden only after setup.
      button.enabled = true
      // Place larger review controls directly above the red shutter, between it and
      // the captured image, in the same head-locked camera space.
      button.getTransform().setLocalPosition(new vec3(x * 0.35, -2.5, -54.5))
      button.getTransform().setLocalScale(new vec3(1.0, 1.0, 1.0))
      const visual = button.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (visual) {
        const material = visual.getMaterial(0).clone()
        material.mainPass.baseColor = color
        material.mainPass.blendMode = BlendMode.Disabled
        visual.clearMaterials()
        visual.addMaterial(material)
      }
      this.addRoundedButtonVisual(button, color, name + " Visual")
      const labelObject = global.scene.createSceneObject(name + " Label")
      labelObject.setParent(button)
      labelObject.getTransform().setLocalPosition(new vec3(0, 0, 0.2))
      const label = labelObject.createComponent("Component.Text") as Text
      label.text = name.indexOf("OK") >= 0 ? "DROP IT HERE" : "RETAKE"
      label.size = 24
      label.renderOrder = 60
      label.depthTest = false
      label.textFill.color = new vec4(1, 1, 1, 1)
      const scripts = button.getComponents("Component.ScriptComponent") as ScriptComponent[]
      scripts.forEach((script) => script.enabled = false)
      const interactable = button.getComponent(Interactable.getTypeName()) as Interactable
      if (interactable) {
        interactable.enabled = true
        // Cloned review buttons must own and register their cloned collider;
        // otherwise SIK keeps the shutter's collider mapping and taps do not
        // reach DROP IT HERE / RETAKE.
        const manager = InteractionManager.getInstance()
        const inheritedColliders = button.getComponents("Physics.ColliderComponent") as any[]
        inheritedColliders.forEach((c) => c.enabled = false)
        // Runtime clones can carry a stale collider mapping. Add a fresh
        // collider on this button object and use only that collider.
        const reviewCollider = button.createComponent("Physics.ColliderComponent") as any
        if (reviewCollider) {
          const shape = Shape.createBoxShape()
          shape.size = new vec3(5.0, 1.9, 0.2)
          reviewCollider.shape = shape
          reviewCollider.enabled = true
        }
        const ownColliders = reviewCollider ? [reviewCollider] : []
        if (manager.interactables.has(interactable)) manager.deregisterInteractable(interactable)
        interactable.colliders = ownColliders as any
        manager.registerInteractable(interactable)
        console.log("[ReviewDebug] " + name + " collider count=" + ownColliders.length + " mappingOK=" + (ownColliders.length > 0 && manager.getInteractableByCollider(ownColliders[0]) === interactable))
        const originalScale = button.getTransform().getLocalScale()
        let actionHandled = false
        const resetActionGuard = (): void => {
          const reset = this.createEvent("DelayedCallbackEvent")
          reset.bind(() => { actionHandled = false })
          reset.reset(0.25)
        }
        const invokeAction = (): void => {
          if (actionHandled) return
          actionHandled = true
          console.log("[StillPhotoCaptureTest] Review button pressed: " + name)
          // Execute the existing confirmation/retry callback immediately.
          // The guard still prevents duplicate trigger deliveries while the
          // callback moves to the next screen.
          callback()
          resetActionGuard()
        }
        interactable.onTriggerStart.add(() => {
          button.getTransform().setLocalScale(originalScale.uniformScale(0.92))
          const release = this.createEvent("DelayedCallbackEvent")
          release.bind(() => button.getTransform().setLocalScale(originalScale))
          release.reset(0.10)
          invokeAction()
        })
        interactable.onTriggerEnd.add(() => {
          button.getTransform().setLocalScale(originalScale)
          // Some SIK input paths deliver only triggerEnd; preserve a guarded
          // fallback without ever leaving the button permanently locked.
          if (!actionHandled) {
            console.log("[StillPhotoCaptureTest] Review button release fallback: " + name)
            invokeAction()
          }
        })
      }
      button.enabled = false
      return button
    }
    this.confirmButton = makeButton("Photo OK Button", -8, new vec4(0.31, 0.486, 1, 1), () => this.confirmPhoto())
    this.retryButton = makeButton("Photo Retry Button", 8, new vec4(0.953, 0.647, 0.357, 1), () => this.retryPhoto())
    this.reviewButtonsCreated = true
  }

  private applyCameraButtonVisual(): void {
    this.addRoundedButtonVisual(this.sceneObject, new vec4(1.0, 0.08, 0.06, 1), "Camera Shutter Visual")
  }

  /** Adds only a visual child; the existing Interactable/collider remain untouched. */
  private addRoundedButtonVisual(button: SceneObject, color: vec4, name: string): void {
    if (!button) return
    for (let i = 0; i < button.getChildrenCount(); i++) {
      if (button.getChild(i).name === name) return
    }
    this.disableInheritedVisuals(button)
    const visualObject = global.scene.createSceneObject(name)
    visualObject.setParent(button)
    visualObject.getTransform().setLocalPosition(new vec3(0, 0, 0.08))
    visualObject.getTransform().setLocalScale(new vec3(1, 1, 1))
    const rounded = visualObject.createComponent(RoundedRectangle.getTypeName()) as any
    if (name === "Camera Shutter Visual") {
      // The shutter root is already scaled in scene space; keep this child
      // compact so it cannot become a full-screen red backdrop.
      rounded.size = new vec2(0.72, 0.72)
      rounded.cornerRadius = 0.36
    } else {
      rounded.size = new vec2(5.0, 1.9)
      rounded.cornerRadius = 0.5
    }
    rounded.backgroundColor = color
    rounded.initialize()
    visualObject.enabled = true
  }

  private disableRenderVisuals(object: SceneObject): void {
    const visual = object.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (visual) visual.enabled = false
    // Runtime reaction buttons are cloned from the shutter.  The shutter can
    // also carry an Image component, which would render its opaque white
    // square even after the mesh is disabled.  Disable that inherited image;
    // the transparent reaction PNG is added as a separate child afterwards.
    const inheritedImage = object.getComponent("Component.Image") as Image
    if (inheritedImage) inheritedImage.enabled = false
    for (let i = 0; i < object.getChildrenCount(); i++) {
      this.disableRenderVisuals(object.getChild(i))
    }
  }

  /**
   * Reaction buttons are input-only clones of the working shutter.  Remove
   * every copied child before adding the PNG so a stale shutter/rounded plate
   * can never render an opaque square behind the reaction artwork.  The root
   * Interactable and collider are deliberately left untouched.
   */
  private removeCopiedVisualChildren(button: SceneObject): void {
    if (!button) return
    for (let i = button.getChildrenCount() - 1; i >= 0; i--) {
      const child = button.getChild(i)
      if (child) child.destroy()
    }
  }

  /** Disable one complete reaction panel, including its input registrations. */
  private hideReactionPanel(owner: SceneObject): void {
    if (!owner) return
    const buttons = this.reactionPanels.get(owner)
    const manager = InteractionManager.getInstance()
    if (buttons) {
      buttons.forEach((button) => {
        const interactable = button.getComponent(Interactable.getTypeName()) as Interactable
        if (interactable && manager.interactables.has(interactable)) manager.deregisterInteractable(interactable)
        if (interactable) interactable.enabled = false
        const collider = button.getComponent("Physics.ColliderComponent") as any
        if (collider) collider.enabled = false
        button.enabled = false
      })
    }
    const root = this.reactionPanelRoots.get(owner)
    if (root) {
      root.enabled = false
      positionReactionPanel(owner, root)
    }
    console.log("[ReactionFix] panel hidden drop=" + owner.name)
  }

  /** Disable visuals copied from the shutter while preserving input pieces. */
  private disableInheritedVisuals(object: SceneObject): void {
    if (!object) return
    const mesh = object.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (mesh) mesh.enabled = false
    const image = object.getComponent("Component.Image") as Image
    if (image) image.enabled = false
    const text = object.getComponent("Component.Text") as Text
    if (text) text.enabled = false
    for (let i = 0; i < object.getChildrenCount(); i++) this.disableInheritedVisuals(object.getChild(i))
  }

  private setReviewControls(enabled: boolean): void {
    if (this.confirmButton) {
      this.confirmButton.enabled = enabled
      const interactable = this.getInteractable(this.confirmButton)
      if (interactable) interactable.enabled = enabled
    }
    if (this.retryButton) {
      this.retryButton.enabled = enabled
      const interactable = this.getInteractable(this.retryButton)
      if (interactable) interactable.enabled = enabled
    }
  }

  private confirmPhoto(): void {
    const cameraCard = this.findSibling("Camera UI Card Background")
    if (cameraCard) cameraCard.enabled = false
    const photoObject = this.capturedImage.getSceneObject()
    const photoTransform = photoObject.getTransform()
    const worldPosition = photoTransform.getWorldPosition()
    const worldRotation = photoTransform.getWorldRotation()
    console.log("[StillPhotoCaptureTest] Confirmed Drop placement=" + worldPosition.toString())
    // Keep exactly the same square proportions used by the review surface;
    // parent scale differences must not make the confirmed Drop look stretched.
    const currentPhotoScale = photoTransform.getWorldScale()
    const squarePhotoSize = Math.max(currentPhotoScale.x, currentPhotoScale.y)
    const photoWorldScale = new vec3(squarePhotoSize, squarePhotoSize, currentPhotoScale.z)
    photoTransform.setWorldScale(photoWorldScale)
    // Keep the frame size unchanged while lowering only the local user's photo
    // slightly inside it for a cleaner white margin.
    photoTransform.setWorldScale(new vec3(photoWorldScale.x, photoWorldScale.y, photoWorldScale.z))
    // Move the confirmed photo under a persistent world root instead of
    // leaving it under the camera hierarchy. The camera object is disabled
    // after confirmation, so a dedicated enabled root guarantees the Drop
    // remains visible at its captured world pose.
    if (!this.localDropWorldRoot) {
      this.localDropWorldRoot = global.scene.createSceneObject("Local Drop World Root")
      this.localDropWorldRoot.setParentPreserveWorldTransform(null)
      this.localDropWorldRoot.getTransform().setWorldScale(new vec3(1, 1, 1))
      this.localDropWorldRoot.enabled = true
    }
    photoObject.setParent(this.localDropWorldRoot)
    // Re-apply the captured world pose after detaching from the camera UI.
    // This prevents the camera-card parent from overwriting the Drop position
    // when the camera hierarchy is disabled below.
    photoTransform.setWorldPosition(worldPosition)
    photoTransform.setWorldRotation(worldRotation)
    console.log("[StillPhotoCaptureTest] Drop world pose restored=" + photoTransform.getWorldPosition().toString())
    this.createPolaroidFrame(worldPosition, worldRotation, photoWorldScale)
    // Recompute the deterministic remote slots now that the local Drop exists.
    // This makes the local card's sightline an input to the layout even when
    // remote textures finished loading before the user confirmed the photo.
    this.layoutRemoteDropSlots()
    this.resolveDropOverlap(worldPosition)
    // Keep the captured photo as the visible Photo sibling of the confirmed
    // frame.  It is already detached into world space above, so disabling it
    // here would leave only the cloned (and previously disabled) button visual.
    photoObject.enabled = true
    if (this.capturedTexture) {
      this.capturedImage.mainPass.baseTex = this.capturedTexture
      this.capturedImage.enabled = true
      this.capturedImage.renderOrder = 40
    }
    // Small spatial "drop" feedback: the new photo and its frame pop in,
    // overshoot slightly, then settle at their exact saved size.
    const photoDropScale = photoTransform.getWorldScale()
    photoTransform.setWorldScale(photoDropScale.uniformScale(0.78))
    const frameDropScale = this.polaroidFrame ? this.polaroidFrame.getTransform().getWorldScale() : null
    if (this.polaroidFrame && frameDropScale) this.polaroidFrame.getTransform().setWorldScale(frameDropScale.uniformScale(0.78))
    const dropPop = this.createEvent("DelayedCallbackEvent")
    dropPop.bind(() => {
      if (!photoObject.enabled) return
      photoTransform.setWorldScale(photoDropScale.uniformScale(1.08))
      if (this.polaroidFrame && frameDropScale) this.polaroidFrame.getTransform().setWorldScale(frameDropScale.uniformScale(1.08))
      const dropSettle = this.createEvent("DelayedCallbackEvent")
      dropSettle.bind(() => {
        if (!photoObject.enabled) return
        photoTransform.setWorldScale(photoDropScale)
        if (this.polaroidFrame && frameDropScale) this.polaroidFrame.getTransform().setWorldScale(frameDropScale)
      })
      dropSettle.reset(0.12)
    })
    dropPop.reset(0.10)
    const saveCloudDrop = (globalThis as any).__saveDropCloud
    if (saveCloudDrop && this.capturedTexture) {
      console.log("[StillPhotoCaptureTest] Persisting confirmed Drop through DropRepository")
      saveCloudDrop(this.capturedTexture)
    } else {
      console.warn("[StillPhotoCaptureTest] DropRepository save callback unavailable")
    }
    const markPhotoConfirmed = (globalThis as any).__markPhotoConfirmed
    if (markPhotoConfirmed) markPhotoConfirmed()
    const revealDrops = (globalThis as any).__revealNearbyDrops
    if (revealDrops) revealDrops()
    this.setReviewControls(false)
    this.interactable.enabled = false
    this.sceneObject.enabled = false
  }

  /** Shows a short spatial confirmation when the user created the first Drop
   * in the current 50 m area.  This is deliberately visual-only and has no
   * collider or Interactable, so it cannot affect the existing controls. */
  private showFirstDropMessage(): void {
    if (this.firstDropMessageRoot) this.firstDropMessageRoot.destroy()
    const cameraProvider = WorldCameraFinderProvider.getInstance()
    const cameraTransform = cameraProvider.getComponent().getTransform()
    const cameraPosition = cameraTransform.getWorldPosition()
    const messagePosition = cameraProvider.getForwardPosition(125)
    const messageRoot = global.scene.createSceneObject("First Drop Message")
    messageRoot.getTransform().setWorldPosition(messagePosition)
    messageRoot.getTransform().setWorldRotation(quat.lookAt(cameraPosition.sub(messagePosition), new vec3(0, 1, 0)))
    messageRoot.getTransform().setWorldScale(new vec3(1, 1, 1))
    messageRoot.enabled = true

    const background = global.scene.createSceneObject("First Drop Message Background")
    background.setParent(messageRoot)
    background.getTransform().setLocalPosition(new vec3(0, 0, 0))
    const rounded = background.createComponent(RoundedRectangle.getTypeName()) as any
    rounded.size = new vec2(5.2, 1.25)
    rounded.cornerRadius = 0.22
    rounded.backgroundColor = new vec4(0.98, 0.96, 0.90, 1)
    rounded.initialize()
    background.enabled = true

    const textObject = global.scene.createSceneObject("First Drop Message Text")
    textObject.setParent(messageRoot)
    textObject.getTransform().setLocalPosition(new vec3(0, 0, 0.08))
    textObject.getTransform().setLocalScale(new vec3(0.16, 0.16, 1))
    const text = textObject.createComponent("Component.Text") as Text
    text.text = "YOU'RE THE FIRST DROP HERE ✦"
    text.size = 18
    text.horizontalAlignment = HorizontalAlignment.Center
    text.verticalAlignment = VerticalAlignment.Center
    text.textFill.color = new vec4(0.14, 0.10, 0.08, 1)
    text.renderOrder = 250
    text.depthTest = false
    textObject.enabled = true
    this.firstDropMessageRoot = messageRoot
    console.log("[FirstDropMessage] shown")

    // Small entrance/exit scale feedback, then hide the complete panel. The
    // root has no collider, so this cannot block Drop or camera interactions.
    messageRoot.getTransform().setLocalScale(new vec3(0.88, 0.88, 0.88))
    const enter = this.createEvent("DelayedCallbackEvent")
    enter.bind(() => {
      if (messageRoot.enabled) messageRoot.getTransform().setLocalScale(new vec3(1, 1, 1))
    })
    enter.reset(0.10)
    const exit = this.createEvent("DelayedCallbackEvent")
    exit.bind(() => {
      if (!messageRoot.enabled) return
      messageRoot.getTransform().setLocalScale(new vec3(0.88, 0.88, 0.88))
      const hide = this.createEvent("DelayedCallbackEvent")
      hide.bind(() => {
        if (messageRoot) messageRoot.enabled = false
        if (this.firstDropMessageRoot === messageRoot) this.firstDropMessageRoot = null
        console.log("[FirstDropMessage] hidden")
      })
      hide.reset(0.18)
    })
    exit.reset(2.8)
  }

  private createPolaroidFrame(position: vec3, rotation: quat, photoScale: vec3): void {
    if (this.polaroidFrame) return
    const parent = this.sceneObject.getParent()
    if (!parent) return
    // Use a clean world-space container so no shutter/camera visual is copied
    // into the confirmed Drop. The single backing below is its only frame.
    const frame = global.scene.createSceneObject("Confirmed Polaroid Frame")
    frame.enabled = true
    frame.setParentPreserveWorldTransform(null)
    const transform = frame.getTransform()
    // Keep the backing centered on the captured photo; depth is handled by the
    // backing's local Z offset below, not by shifting it vertically.
    transform.setWorldPosition(position.add(new vec3(0, 0, -0.2)))
    transform.setWorldRotation(rotation)
    // Keep the confirmed Drop backing square, matching the square photo.
    const squareFrameSize = Math.max(photoScale.x, photoScale.y) * 1.18
    transform.setWorldScale(new vec3(squareFrameSize, squareFrameSize, photoScale.z))
    // Add an explicit rounded backing behind the confirmed Photo.  The photo
    // itself remains the original captured Image; this backing is a separate
    // non-interactive sibling and cannot occlude it.
    const backing = global.scene.createSceneObject("Confirmed Drop White Backing")
    backing.setParent(frame)
    backing.getTransform().setLocalPosition(new vec3(0, 0, -0.03))
    backing.getTransform().setLocalScale(new vec3(1, 1, 1))
    const backingRounded = backing.createComponent(RoundedRectangle.getTypeName()) as any
    // This backing is a child of the already-scaled Polaroid frame; keep its
    // local size close to unit scale so it is only slightly larger than Photo.
    backingRounded.size = new vec2(1.08, 1.08)
    backingRounded.cornerRadius = 0.10
    backingRounded.backgroundColor = new vec4(0.98, 0.96, 0.90, 1)
    backingRounded.initialize()
    backing.enabled = true
    console.log("[StillPhotoCaptureTest] Confirmed Polaroid visible position=" + transform.getWorldPosition().toString() + " enabled=" + frame.enabled)
    this.polaroidFrame = frame
    // The metadata line is intentionally reserved for Drops created by other
    // users.  The newly-created local Drop remains a clean photo + frame with
    // no distance/time text beneath it.
    this.createReactionButtons(frame)
  }

  private resolveDropOverlap(localDropPosition: vec3): void {
    if (this.remoteDropContainers.length === 0) return
    const provider = WorldCameraFinderProvider.getInstance()
    const cameraPosition = provider.getComponent().getTransform().getWorldPosition()
    const forward = provider.getForwardPosition(100).sub(cameraPosition).normalize()
    const right = provider.right().normalize()
    const up = new vec3(0, 1, 0)
    const dot = (a: vec3, b: vec3): number => a.x * b.x + a.y * b.y + a.z * b.z
    const angleDelta = (a: number, b: number): number => {
      let delta = Math.abs(a - b)
      while (delta > Math.PI) delta -= Math.PI * 2
      return Math.abs(delta)
    }
    const cameraSpace = (position: vec3): {depth: number, side: number, height: number} => {
      const offset = new vec3(
        position.x - cameraPosition.x,
        position.y - cameraPosition.y,
        position.z - cameraPosition.z
      )
      return {
        depth: dot(offset, forward),
        side: dot(offset, right),
        height: dot(offset, up)
      }
    }
    // Include the full white card, not only the image center.  The remote
    // panel is a child of the same container, so moving this container moves
    // the photo, frame, metadata and reactions together.
    const halfExtents = (container: SceneObject): {x: number, y: number} => {
      let halfWidth = 1
      let halfHeight = 1
      if (!container) return {x: halfWidth, y: halfHeight}
      for (let i = 0; i < container.getChildrenCount(); i++) {
        const child = container.getChild(i)
        if (!child) continue
        const name = child.name || ""
        if (name.indexOf("Nearby Supabase Drop") === 0) {
          const scale = child.getTransform().getWorldScale()
          halfWidth = Math.max(halfWidth, Math.abs(scale.x) * 0.56)
          halfHeight = Math.max(halfHeight, Math.abs(scale.y) * 0.56)
        } else if (name.indexOf("Emotion Panel Container") === 0) {
          // The reaction bar is wider than the photo. Include its complete
          // footprint so a correction moves the whole Drop card, not only the
          // image portion visible above it.
          const panelScale = child.getTransform().getWorldScale()
          halfWidth = Math.max(halfWidth, Math.abs(panelScale.x) * 0.80)
          halfHeight = Math.max(halfHeight, Math.abs(panelScale.y) * 0.90)
        }
      }
      return {x: halfWidth, y: halfHeight}
    }
    const localSpace = cameraSpace(localDropPosition)
    const localPhotoScale = this.capturedImage ? this.capturedImage.getSceneObject().getTransform().getWorldScale() : new vec3(1, 1, 1)
    const localFrameScale = this.polaroidFrame ? this.polaroidFrame.getTransform().getWorldScale() : localPhotoScale
    const localHalfExtents = {
      x: Math.max(Math.abs(localPhotoScale.x), Math.abs(localFrameScale.x)) * 0.56,
      y: Math.max(Math.abs(localPhotoScale.y), Math.abs(localFrameScale.y)) * 0.56
    }
    // Compare projected angular bounds in camera space. This catches cards
    // that overlap in Preview even when their world-space centers are far
    // apart (for example, one card is farther behind the other).
    const visualOverlap = (a: vec3, b: vec3, aExtents: {x: number, y: number}, bExtents: {x: number, y: number}): boolean => {
      const aSpace = cameraSpace(a)
      const bSpace = cameraSpace(b)
      const aDepth = Math.max(20, Math.abs(aSpace.depth))
      const bDepth = Math.max(20, Math.abs(bSpace.depth))
      const horizontal = angleDelta(Math.atan2(aSpace.side, aDepth), Math.atan2(bSpace.side, bDepth))
      const vertical = Math.abs(Math.atan2(aSpace.height, aDepth) - Math.atan2(bSpace.height, bDepth))
      const horizontalLimit = Math.atan2(aExtents.x, aDepth) + Math.atan2(bExtents.x, bDepth) + 0.18
      const verticalLimit = Math.atan2(aExtents.y, aDepth) + Math.atan2(bExtents.y, bDepth) + 0.10
      return horizontal < horizontalLimit && vertical < verticalLimit
    }
    // The remote cards are intentionally large in world space. Keep their
    // centers at least 3.2 m apart so the complete photo/frame/panel footprint
    // cannot overlap even when two cards are at different depths.
    const minimumSeparation = 320
    let moved = 0
    const remotes = this.remoteDropContainers.filter((remote) => !!remote && remote.enabled)
    // First keep every remote Drop separate from the local Drop.
    remotes.forEach((remote, index) => {
      if (!localDropPosition) return
      if (!remote || !remote.enabled) return
      const remotePosition = remote.getTransform().getWorldPosition()
      const remoteSpace = cameraSpace(remotePosition)
      const remoteExtents = halfExtents(remote)
      const localAngle = Math.atan2(localSpace.side, localSpace.depth)
      const remoteAngle = Math.atan2(remoteSpace.side, remoteSpace.depth)
      const directlyBehindLocal =
        remoteSpace.depth > localSpace.depth + 25 &&
        angleDelta(remoteAngle, localAngle) < 0.34 &&
        Math.abs(remoteSpace.side - localSpace.side) < 220
      const tooClose = remotePosition.sub(localDropPosition).length < minimumSeparation
      // Add a conservative sightline corridor for the enlarged cards. This
      // catches partial screen overlap even when depth makes the projected
      // bounds look smaller than their actual white frame/panel footprint.
      const sightlineConflict =
        remoteSpace.depth > localSpace.depth - 220 &&
        angleDelta(remoteAngle, localAngle) < 0.80 &&
        Math.abs(remoteSpace.side - localSpace.side) < 520
      const cardOverlap = visualOverlap(remotePosition, localDropPosition, remoteExtents, localHalfExtents) || sightlineConflict
      if (!directlyBehindLocal && !tooClose && !cardOverlap) return
      let side = remoteSpace.side >= localSpace.side ? 1 : -1
      if (Math.abs(remoteSpace.side - localSpace.side) < 35) side = remoteSpace.side >= localSpace.side ? 1 : -1
      const moveDistance = Math.max(minimumSeparation, remoteExtents.x + localHalfExtents.x + 120)
      // Move a Drop out of the local card's sightline, then face it back to
      // the camera.  The forward component is toward the user (negative
      // camera-forward), so the moved card cannot remain behind the local one.
      const offset = right.uniformScale(moveDistance * side)
        .add(forward.uniformScale(directlyBehindLocal ? -60 : 0))
      const movedPosition = remotePosition.add(offset)
      remote.getTransform().setWorldPosition(movedPosition)
      remote.getTransform().setWorldRotation(quat.lookAt(cameraPosition.sub(movedPosition), up))
      moved++
      console.log("[DropLayout] moved remote Drop away from new local Drop index=" + index + " behind=" + directlyBehindLocal + " cardOverlap=" + cardOverlap)
    })
    // Then resolve remote-vs-remote overlaps (async image loads can otherwise
    // produce identical slots even when their requested indices differ).
    for (let pass = 0; pass < 5; pass++) {
      let movedThisPass = false
      for (let i = 0; i < remotes.length; i++) {
        for (let j = 0; j < i; j++) {
          const a = remotes[i].getTransform().getWorldPosition()
          const b = remotes[j].getTransform().getWorldPosition()
          const aExtents = halfExtents(remotes[i])
          const bExtents = halfExtents(remotes[j])
          if (a.sub(b).length >= minimumSeparation && !visualOverlap(a, b, aExtents, bExtents)) continue
          const aSpace = cameraSpace(a)
          const bSpace = cameraSpace(b)
          // Keep the correction away from the user's own Drop as well as
          // away from the other remote. This prevents the pair-separation
          // pass from moving a remote back into the local card's footprint.
          let side = aSpace.side >= localSpace.side ? 1 : -1
          if (Math.abs(aSpace.side - bSpace.side) < 35) side = aSpace.side >= localSpace.side ? 1 : -1
          const shift = Math.max(minimumSeparation, aExtents.x + bExtents.x + 120)
          const separatedPosition = a.add(right.uniformScale(shift * side))
          remotes[i].getTransform().setWorldPosition(separatedPosition)
          remotes[i].getTransform().setWorldRotation(quat.lookAt(cameraPosition.sub(separatedPosition), up))
          moved++
          movedThisPass = true
          console.log("[DropLayout] separated overlapping remote Drops " + j + " and " + i + " fullCard=true")
        }
      }
      if (!movedThisPass) break
    }
    if (moved > 0) console.log("[DropLayout] overlap check moved=" + moved)
  }

  private layoutRemoteDropSlots(): void {
    if (this.remoteDropContainers.length === 0) return
    const provider = WorldCameraFinderProvider.getInstance()
    const cameraTransform = provider.getComponent().getTransform()
    const cameraPosition = cameraTransform.getWorldPosition()
    const forward = provider.getForwardPosition(100).sub(cameraPosition).normalize()
    const right = provider.right().normalize()
    const up = new vec3(0, 1, 0)
    const dot = (a: vec3, b: vec3): number => a.x * b.x + a.y * b.y + a.z * b.z
    const normalizeAngle = (angle: number): number => {
      while (angle > Math.PI) angle -= Math.PI * 2
      while (angle < -Math.PI) angle += Math.PI * 2
      return angle
    }
    const angleDistance = (a: number, b: number): number => Math.abs(normalizeAngle(a - b))
    const activeRemotes = this.remoteDropContainers.filter((remote) => !!remote && remote.enabled)

    // The local Drop is the reference point users are looking at after a
    // capture.  Reserve a wide angular corridor around it so no downloaded
    // Drop can be placed behind it in the camera's line of sight.
    let ownAngle = 0
    let ownDepth = 0
    let ownSide = 0
    let hasOwnDrop = false
    const ownObject = this.capturedImage ? this.capturedImage.getSceneObject() : null
    if (ownObject && ownObject.enabled) {
      const ownOffset = ownObject.getTransform().getWorldPosition().sub(cameraPosition)
      ownDepth = dot(ownOffset, forward)
      ownSide = dot(ownOffset, right)
      if (Math.abs(ownDepth) > 1 || Math.abs(ownSide) > 1) {
        ownAngle = Math.atan2(ownSide, ownDepth)
        hasOwnDrop = true
      }
    }

    // Fixed world slots: each index has its own angle/radius, so asynchronous
    // texture callbacks can never collapse multiple Drops into one position.
    // A broad spacing step keeps the enlarged Polaroids from sharing a view
    // angle; the small deterministic radius/height offsets preserve spatial
    // discovery without moving with the user's head.
    const placedAngles: number[] = []
    const slotCount = Math.max(1, activeRemotes.length)
    const baseStep = slotCount === 1 ? 0 : Math.max(0.78, (Math.PI * 2) / slotCount)
    activeRemotes.forEach((remote, index) => {
      if (!remote || !remote.enabled) return
      let angle = normalizeAngle(ownAngle + Math.PI * 0.5 + index * baseStep)
      // Keep every slot outside the local card's sightline. If a candidate is
      // too close to the local angle or would sit farther away on the same
      // ray, move it to the opposite side in a deterministic way.
      for (let attempt = 0; attempt < 12; attempt++) {
        const candidateRadius = 390 + (index % 3) * 65 + Math.floor(index / 3) * 18
        const candidateSide = Math.sin(angle) * candidateRadius
        const candidateDepth = Math.cos(angle) * candidateRadius
        const behindOwn = hasOwnDrop && candidateDepth > ownDepth + 35 &&
          angleDistance(angle, ownAngle) < 0.92 && Math.abs(candidateSide - ownSide) < 520
        const tooCloseToOwnAngle = hasOwnDrop && angleDistance(angle, ownAngle) < 0.92
        const tooCloseToRemoteAngle = placedAngles.some((placed) => angleDistance(angle, placed) < 0.62)
        if (!behindOwn && !tooCloseToOwnAngle && !tooCloseToRemoteAngle) break
        angle = normalizeAngle(angle + (index % 2 === 0 ? 1 : -1) * (0.34 + attempt * 0.08))
      }
      placedAngles.push(angle)
      const radius = 390 + (index % 3) * 65 + Math.floor(index / 3) * 18
      const height = ((index % 5) - 2) * 20
      const position = cameraPosition
        .add(right.uniformScale(Math.sin(angle) * radius))
        .add(forward.uniformScale(Math.cos(angle) * radius))
        .add(up.uniformScale(height))
      remote.getTransform().setWorldPosition(position)
      // Keep the complete Drop card (photo, frame and reaction UI) facing the
      // user. The rotation is levelled to world-up so cards do not tilt with
      // the camera roll/pitch.
      remote.getTransform().setWorldRotation(quat.lookAt(cameraPosition.sub(position), up))
      console.log("[DropLayout] slot=" + index + " angle=" + angle.toFixed(2) + " position=" + position.toString() + " avoidsOwn=" + hasOwnDrop)
    })
  }

  private spawnNearbyDrop(texture: Texture, index: number, dropId?: string, counts?: any, total?: number, distanceMeters?: number, createdAt?: string): void {
    console.log("[REMOTE TRACE] ENTER actual creator")
    console.log("[REMOTE TRACE] texture size = " + texture.getWidth() + "x" + texture.getHeight())
    this.remoteTextures.push(texture)
    if (!this.displayMaterial && !this.capturedImage.getMaterial(0)) {
      this.pendingRemoteDrops.push({texture, index, dropId, counts, total, distanceMeters, createdAt})
      return
    }
    let parent = this.capturedImage.getSceneObject().getParent() || this.sceneObject.getParent()
    if (!parent) {
      if (!this.remoteWorldRoot) this.remoteWorldRoot = global.scene.createSceneObject("Remote Drops World Root")
      parent = this.remoteWorldRoot
    }
    const drop = parent.copySceneObject(this.capturedImage.getSceneObject())
    drop.name = "Nearby Supabase Drop " + (index + 1)
    drop.enabled = true
    drop.setParentPreserveWorldTransform(null)
    const sourceMaterial = this.displayMaterial || this.capturedImage.getMaterial(0)
    if (!sourceMaterial) { console.warn("[StillPhotoCaptureTest] Remote photo source material missing"); return }
    const material = sourceMaterial.clone()
    material.mainPass.baseTex = texture
    material.mainPass.baseColor = new vec4(1, 1, 1, 1)
    material.mainPass.blendMode = BlendMode.PremultipliedAlpha
    ;(material.mainPass as any).opacity = 1
    const image = drop.getComponent("Component.Image") as Image
    if (image) {
      image.clearMaterials()
      image.addMaterial(material)
      image.mainPass.baseTex = texture
      image.stretchMode = StretchMode.Fit
      ;(image as any).aspect = 1
      ;(image as any).aspect = 1
      image.renderOrder = 40
      image.enabled = true
      console.log("[StillPhotoCaptureTest] Remote photo texture " + (index + 1) + " size=" + texture.getWidth() + "x" + texture.getHeight() + " photoRendererFound=true material=Image.mainPass.baseTex textureAssigned=" + (image.mainPass.baseTex === texture))
      console.log("[REMOTE TRACE] photo Image exists = true")
      console.log("[REMOTE TRACE] baseTex assigned = " + (image.mainPass.baseTex === texture))
    } else {
      console.warn("[StillPhotoCaptureTest] Remote photo renderer not found for " + (index + 1))
    }
    const cameraProvider = WorldCameraFinderProvider.getInstance()
    const cameraTransform = cameraProvider.getComponent().getTransform()
    const cameraPosition = cameraTransform.getWorldPosition()
    const center = cameraProvider.getForwardPosition(170)
    const right = cameraProvider.right()
    const up = cameraProvider.up()
    // Spatial discovery layout: deterministic positions from 2–5 m around the
    // user, including side and rear positions, never a stacked gallery.
    const count = Math.max(1, total || 1)
    // Deterministic front-facing circular arc. Keeping the arc in front of the
    // user avoids Drops being hidden behind room walls while still spacing
    // them around the view. Radius is approximately 2–5 metres.
    const radius = Math.min(500, 280 + ((index * 73) % 190))
    const angle = count === 1 ? 0 : -1.15 + (index / Math.max(1, count - 1)) * 2.3
    const horizontal = Math.sin(angle) * radius
    const depth = Math.cos(angle) * radius
    const vertical = Math.sin(index * 1.7) * 18
    const forwardToView = center.sub(cameraPosition).normalize()
    let worldPosition = cameraPosition.add(right.uniformScale(horizontal)).add(up.uniformScale(vertical)).add(forwardToView.uniformScale(depth))
    // Preserve each unique arc position even when it starts just outside the
    // current FoV; users can look around to discover those Drops.
    drop.getTransform().setWorldPosition(worldPosition)
    // Build a level look-at rotation for this exact Drop position. Copying the
    // camera quaternion also copies its pitch/roll, which makes remote cards
    // appear tilted when the user is looking from a different angle.
    const facingRotation = quat.lookAt(cameraPosition.sub(worldPosition), new vec3(0, 1, 0))
    drop.getTransform().setWorldRotation(facingRotation)
    // Match the confirmed local photo's world size exactly (square), rather
    // than inheriting the smaller remote fallback scale.
    const localWorldScale = this.capturedImage.getSceneObject().getTransform().getWorldScale()
    // Remote Drops can load before the first local capture initializes its
    // surface scale. Use the same known capture scale as a fallback so they
    // never spawn as near-zero thumbnails on the first reveal.
    const captureSurfaceSize = 22 * 0.55
    const localPhotoSize = Math.max(localWorldScale.x, localWorldScale.y, captureSurfaceSize)
    // Remote Drops from other users are rendered at twice their previous
    // visible size. Keep the multiplier on the Photo itself (rather than on
    // the unit-scale container) so its frame, metadata and reaction panel can
    // follow the same proportions without changing the user's own Drop.
    const remotePhotoSize = localPhotoSize * 2.56
    // Keep the remote surface square and independent from any inherited
    // non-uniform scale; this matches the local Drop proportions exactly.
    drop.getTransform().setWorldScale(new vec3(remotePhotoSize, remotePhotoSize, localWorldScale.z * 2))
    const container = global.scene.createSceneObject("Remote Drop Container " + (dropId || index))
    container.enabled = true
    container.setParentPreserveWorldTransform(null)
    container.getTransform().setWorldPosition(drop.getTransform().getWorldPosition())
    container.getTransform().setWorldRotation(drop.getTransform().getWorldRotation())
    container.getTransform().setWorldScale(new vec3(1, 1, 1))
    this.remoteDropContainers.push(container)
    // Reuse the confirmed Polaroid frame as the remote Drop backing so every
    // downloaded photo has the same white frame/background as the local one.
    let frameCopy: SceneObject = null
    if (this.polaroidFrame || this.sceneObject) {
      // Use the proven visible RenderMeshVisual from the shutter base as the
      // white backing; photo remains a separate sibling Image object.
      // Copy only the proven photo surface, never the whole camera hierarchy.
      // The previous camera-root clone brought hidden/oversized visuals into
      // each remote Drop and could occlude the downloaded texture.
      frameCopy = parent.copySceneObject(this.capturedImage.getSceneObject())
      frameCopy.name = "Remote Polaroid White Frame " + (index + 1)
      frameCopy.setParent(container)
      frameCopy.getComponents("Component.ScriptComponent").forEach((s: ScriptComponent) => s.enabled = false)
      const frameInteractable = frameCopy.getComponent(Interactable.getTypeName()) as Interactable
      if (frameInteractable) frameInteractable.enabled = false
      const frameVisual = frameCopy.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (frameVisual) {
        const white = frameVisual.getMaterial(0).clone()
        white.mainPass.baseColor = new vec4(1, 1, 1, 1)
        white.mainPass.blendMode = BlendMode.Disabled
        frameVisual.clearMaterials(); frameVisual.addMaterial(white)
        frameVisual.enabled = true
      }
      const frameImage = frameCopy.getComponent("Component.Image") as Image
      if (frameImage) {
        const white = sourceMaterial.clone()
        ;(white.mainPass as any).baseTex = null
        white.mainPass.baseColor = new vec4(0.98, 0.96, 0.90, 1)
        white.mainPass.blendMode = BlendMode.Disabled
        frameImage.clearMaterials(); frameImage.addMaterial(white)
        // The frame is only a backing surface. Keep its inherited Image
        // renderer disabled so it can never cover the remote photo texture.
        frameImage.renderOrder = 10
        frameImage.enabled = false
      }
      for (let i = 0; i < frameCopy.getChildrenCount(); i++) {
        const child = frameCopy.getChild(i)
        if (child.name === "Camera Shutter Visual") {
          const childVisual = child.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
          if (childVisual) {
            const white = childVisual.getMaterial(0).clone()
            white.mainPass.baseColor = new vec4(1, 1, 1, 1)
            white.mainPass.blendMode = BlendMode.Disabled
            childVisual.clearMaterials(); childVisual.addMaterial(white); childVisual.enabled = true
          }
        }
      }
      const enableWhiteVisuals = (root: SceneObject): void => {
        const visual = root.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
        if (visual) {
          const white = visual.getMaterial(0).clone()
          white.mainPass.baseColor = new vec4(1, 1, 1, 1)
          white.mainPass.blendMode = BlendMode.Disabled
          visual.clearMaterials(); visual.addMaterial(white); visual.enabled = true
        }
        for (let i = 0; i < root.getChildrenCount(); i++) enableWhiteVisuals(root.getChild(i))
      }
      enableWhiteVisuals(frameCopy)
      frameCopy.getTransform().setLocalPosition(new vec3(0, 0, 0))
      frameCopy.getTransform().setLocalScale(new vec3(1, 1, 1))
      frameCopy.getTransform().setWorldPosition(worldPosition)
      const roundedFrame = frameCopy.createComponent(RoundedRectangle.getTypeName()) as any
      // Give the frame a little extra vertical room for the metadata line
      // while preserving a clean, uniform white border around the photo.
      roundedFrame.size = new vec2(1.10, 1.28)
      roundedFrame.cornerRadius = 0.10
      roundedFrame.backgroundColor = new vec4(0.96, 0.94, 0.88, 1)
      roundedFrame.initialize()
      frameCopy.enabled = true
    }
    drop.setParent(container)
    drop.getTransform().setLocalPosition(new vec3(0, 0, 0))
    drop.getTransform().setLocalRotation(quat.quatIdentity())
    drop.getTransform().setLocalScale(new vec3(remotePhotoSize, remotePhotoSize, localWorldScale.z * 2))
    console.log("[ReactionUI] polaroid resized")
    const toCamera = cameraPosition.sub(worldPosition).normalize()
    const finalWorldPosition = worldPosition.add(toCamera.uniformScale(0.5))
    drop.getTransform().setWorldPosition(finalWorldPosition)
    if (frameCopy) {
      frameCopy.getTransform().setWorldRotation(facingRotation)
      // The frame is a sibling behind the photo.  Its larger Y extent leaves a
      // readable white strip below the image for the distance/time line.
      const frameSize = remotePhotoSize * 1.08
      frameCopy.getTransform().setWorldScale(new vec3(frameSize, frameSize, localWorldScale.z * 2))
      frameCopy.getTransform().setWorldPosition(finalWorldPosition.sub(toCamera.uniformScale(0.01)))
      frameCopy.enabled = true
    }
    // Apply the deterministic slot layout first.  The overlap/sightline pass
    // must run afterwards; otherwise this layout would immediately undo the
    // correction and place a remote card behind the user's own Drop again.
    this.layoutRemoteDropSlots()
    if (this.localDropWorldRoot && this.capturedImage && this.capturedImage.enabled) {
      this.resolveDropOverlap(this.capturedImage.getSceneObject().getTransform().getWorldPosition())
    }
    console.log("[ReactionFix] photo centered: true")
    console.log("[DropVisibility] id=" + (dropId || drop.name) + " world=" + drop.getTransform().getWorldPosition().toString() + " scale=" + drop.getTransform().getWorldScale().toString() + " inFoV=" + cameraProvider.inFoV(drop.getTransform().getWorldPosition()) + " photoEnabled=" + drop.enabled + " frameEnabled=" + (!!frameCopy && frameCopy.enabled))
    this.addDropInfo(container, remotePhotoSize, distanceMeters, createdAt)
    const collider = drop.createComponent("Physics.ColliderComponent") as any
    if (collider) { const shape = Shape.createBoxShape(); shape.size = new vec3(0.7, 0.7, 0.1); collider.shape = shape }
    const photoInteractable = drop.createComponent(Interactable.getTypeName()) as Interactable
    if (photoInteractable) {
      photoInteractable.targetingMode = 3
      photoInteractable.enabled = true
      photoInteractable.colliders = collider ? [collider] as any : [] as any
      const interactionManager = InteractionManager.getInstance()
      if (interactionManager.interactables.has(photoInteractable)) interactionManager.deregisterInteractable(photoInteractable)
      interactionManager.registerInteractable(photoInteractable)
      console.log("[EmotionDebug] photo=" + (dropId || drop.name) + " mappingOK=" + (collider && interactionManager.getInteractableByCollider(collider) === photoInteractable))
      photoInteractable.onTriggerStart.add((event: any) => {
        const target = event && event.target
        console.log("[EmotionDebug] PHOTO EVENT target=" + (target && target.getSceneObject ? target.getSceneObject().name : drop.name))
        // SIK bubbles trigger events through interactable ancestors. Only the
        // photo's own Interactable may open/close this Drop's reaction panel;
        // a reaction button event must never re-enter this handler.
        if (target !== photoInteractable) return
        // Close every other reaction panel and restore the previous Drop.  Use
        // the same helper for every path so hidden panels cannot leave stale
        // Interactable/collider registrations behind.
        this.reactionPanelRoots.forEach((root, owner) => {
          if (owner !== drop) this.hideReactionPanel(owner)
        })
        if (this.enlargedDrop && this.enlargedDropScale) {
          this.enlargedDrop.getTransform().setLocalScale(this.enlargedDropScale)
          if (this.enlargedFrame && this.enlargedFrameScale) this.enlargedFrame.getTransform().setLocalScale(this.enlargedFrameScale)
          if (this.enlargedInfo && this.enlargedInfoScale && this.enlargedInfoPosition) {
            this.enlargedInfo.getTransform().setLocalScale(this.enlargedInfoScale)
            this.enlargedInfo.getTransform().setLocalPosition(this.enlargedInfoPosition)
          }
        }
        if (this.selectedDrop === drop) {
          this.hideReactionPanel(drop)
          this.selectedDrop = null
          this.enlargedDrop = null
          this.enlargedDropScale = null
          this.enlargedFrame = null
          this.enlargedFrameScale = null
          this.enlargedInfo = null
          this.enlargedInfoScale = null
          this.enlargedInfoPosition = null
          console.log("[ReactionFix] deselected drop=" + (dropId || drop.name) + " panelVisible=false")
          return
        }
        this.enlargedDrop = drop
        this.selectedDrop = drop
        this.enlargedDropScale = drop.getTransform().getLocalScale()
        drop.getTransform().setLocalScale(this.enlargedDropScale.uniformScale(2.5))
        this.enlargedFrame = frameCopy
        this.enlargedFrameScale = frameCopy ? frameCopy.getTransform().getLocalScale() : null
        if (frameCopy && this.enlargedFrameScale) frameCopy.getTransform().setLocalScale(this.enlargedFrameScale.uniformScale(2.5))
        // The info line is a sibling of the remote Photo under its Drop
        // container. Scale and offset it by the same factor as the photo and
        // frame so it keeps the same proportional position below the card.
        const infoOwner = drop.getParent() || drop
        const infoObject = this.dropInfoObjects.get(drop) || this.dropInfoObjects.get(infoOwner)
        this.enlargedInfo = infoObject || null
        this.enlargedInfoScale = infoObject ? infoObject.getTransform().getLocalScale() : null
        this.enlargedInfoPosition = infoObject ? infoObject.getTransform().getLocalPosition() : null
        if (infoObject && this.enlargedInfoScale && this.enlargedInfoPosition) {
          infoObject.getTransform().setLocalScale(this.enlargedInfoScale.uniformScale(2.5))
          infoObject.getTransform().setLocalPosition(this.enlargedInfoPosition.uniformScale(2.5))
          console.log("[DropInfo] enlarged with Drop=" + (dropId || drop.name))
        }
        const panelRoot = this.reactionPanelRoots.get(drop)
        // Enable the sibling panel first so its button hierarchy is active
        // before SIK receives the button colliders again.
        if (panelRoot) {
          // The selected photo grows, so recompute the panel edge from the
          // enlarged frame before making the panel visible. This keeps the
          // white bar directly below the photo instead of inside/above it.
          positionReactionPanel(drop, panelRoot)
          panelRoot.enabled = true
        }
        const panelButtons = this.reactionPanels.get(drop)
        if (panelButtons) panelButtons.forEach((b) => {
          b.enabled = true
          const reactionInteractable = b.getComponent(Interactable.getTypeName()) as Interactable
          const reactionCollider = b.getComponent("Physics.ColliderComponent") as any
          if (reactionInteractable && reactionCollider) {
            const manager = InteractionManager.getInstance()
            // Re-register on every panel open. SIK can retain the Interactable
            // object after its parent was disabled, while its collider mapping
            // is no longer active. Repeating the proven order restores the
            // collider map before the user can tap the reaction.
            if (manager.interactables.has(reactionInteractable)) manager.deregisterInteractable(reactionInteractable)
            reactionCollider.enabled = true
            reactionInteractable.colliders = [reactionCollider] as any
            reactionInteractable.enabled = true
            manager.registerInteractable(reactionInteractable)
            const mapped = manager.getInteractableByCollider(reactionCollider)
            console.log("[ReactionFix] interactable reopened=" + (mapped === reactionInteractable) + " button=" + b.name)
          }
        })
        console.log("[ReactionUI] panel opened drop=" + (dropId || drop.name) + " visible=" + (!!panelRoot && panelRoot.enabled) + " buttons=" + (panelButtons ? panelButtons.length : 0))
        console.log("[StillPhotoCaptureTest] Remote photo pressed: " + (dropId || "local") + " panel=" + (!!panelRoot && panelRoot.enabled))
      })
    }
    console.log("[StillPhotoCaptureTest] Remote Polaroid " + (index + 1) + " position=" + worldPosition.toString() + " inFoV=" + cameraProvider.inFoV(worldPosition) + " scale=" + drop.getTransform().getWorldScale().toString() + " parent=" + (drop.getParent() ? drop.getParent().name : "null") + " enabled=" + drop.enabled)
    this.createReactionButtons(drop, dropId, counts)
    if (dropId) {
      const tapButton = parent.copySceneObject(this.sceneObject)
      tapButton.name = "Show Emotions Button " + dropId
      tapButton.setParent(container)
      tapButton.enabled = true
      tapButton.getTransform().setLocalPosition(new vec3(0, -0.8, -2))
      tapButton.getTransform().setLocalScale(new vec3(0.3, 0.3, 0.3))
      const originalButtonScale = tapButton.getTransform().getLocalScale()
      const buttonCollider = tapButton.getComponents("Physics.ColliderComponent") as any[]
      buttonCollider.forEach((c) => { const shape = Shape.createBoxShape(); shape.size = new vec3(1, 1, 0.2); c.shape = shape })
      const buttonVisual = tapButton.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (buttonVisual) { const buttonMaterial = buttonVisual.getMaterial(0).clone(); buttonMaterial.mainPass.baseColor = new vec4(0.05, 0.25, 1, 1); buttonMaterial.mainPass.blendMode = BlendMode.Disabled; buttonVisual.clearMaterials(); buttonVisual.addMaterial(buttonMaterial); buttonVisual.renderOrder = 100 }
      const label = tapButton.createComponent("Component.Text") as Text
      label.text = "EMOTIONS"
      label.size = 18
      label.textFill.color = new vec4(1, 1, 1, 1)
      label.getSceneObject().getTransform().setLocalPosition(new vec3(0, 0, -0.2))
      const tapInteractable = tapButton.getComponent(Interactable.getTypeName()) as Interactable
      tapButton.getComponents("Component.ScriptComponent").forEach((s: ScriptComponent) => {
        if (s !== tapInteractable) s.enabled = false
      })
      if (tapInteractable) {
        tapInteractable.enabled = true
        const colliders = tapButton.getComponents("Physics.ColliderComponent") as any[]
        tapInteractable.colliders = colliders as any
        const manager = InteractionManager.getInstance()
        manager.registerInteractable(tapInteractable)
        console.log("[EmotionDebug] interactable exists=" + !!tapInteractable + " enabledInHierarchy=" + tapButton.enabled + " collider count=" + colliders.length)
        colliders.forEach((c) => console.log("[EmotionDebug] collider object=" + c.getSceneObject().name + " mapped to=" + (manager.getInteractableByCollider(c) ? manager.getInteractableByCollider(c).sceneObject.name : "null")))
        console.log("[EmotionDebug] registration OK=" + (colliders.length > 0 && manager.getInteractableByCollider(colliders[0]) === tapInteractable))
        tapInteractable.onTriggerStart.add((event: any) => {
        console.log("[EmotionDebug] BUTTON DOWN " + dropId)
        if (event && event.stopPropagation) event.stopPropagation()
        tapButton.getTransform().setLocalScale(originalButtonScale.uniformScale(1.15))
        console.log("[StillPhotoCaptureTest] Blue emotion button pressed: " + dropId)
        const panel = this.reactionPanels.get(drop)
        if (panel) panel.forEach((button) => button.enabled = true)
        })
        tapInteractable.onTriggerEnd.add((event: any) => {
          console.log("[EmotionDebug] BUTTON UP " + dropId)
          if (event && event.stopPropagation) event.stopPropagation()
          tapButton.getTransform().setLocalScale(originalButtonScale)
          const panel = this.reactionPanels.get(drop)
          if (panel) panel.forEach((button) => button.enabled = true)
        })
      }
      console.log("[StillPhotoCaptureTest] Emotion button created enabled=" + tapButton.enabled)
    }
    console.log("[REMOTE TRACE] finished")
  }

  private addDropInfo(container: SceneObject, photoSize: number, distanceMeters?: number, createdAt?: string): void {
    if (!container) return
    const isRemoteDrop = (container.name || "").indexOf("Remote Drop Container") >= 0 ||
      (container.name || "").indexOf("Nearby Supabase Drop Container") >= 0
    // Never attach metadata to the user's own Drop.  Keep this guard here as
    // well as at the local creation call-site so future refresh/reveal paths
    // cannot accidentally recreate the old "0m · now" label on that card.
    if (!isRemoteDrop) {
      const staleInfo = this.dropInfoObjects.get(container)
      if (staleInfo) {
        staleInfo.destroy()
        this.dropInfoObjects.delete(container)
      }
      console.log("[DropInfoFix] local Drop label suppressed=" + container.name)
      return
    }
    const info = global.scene.createSceneObject("Drop Info " + container.name)
    info.setParent(container)
    // Every Drop (remote and local) owns its own label under the Drop root.
    // Use the actual square size instead of a fixed world offset so the line
    // stays attached to each card when its size/position changes.
    const cardSize = Math.max(1, Number(photoSize) || 1)
    const cameraProvider = WorldCameraFinderProvider.getInstance()
    const cameraPosition = cameraProvider.getComponent().getTransform().getWorldPosition()
    const cardPosition = container.getTransform().getWorldPosition()
    const toCamera = cameraPosition.sub(cardPosition).normalize()
    const cardRotation = container.getTransform().getWorldRotation()
    // Put the line below the photo (not inside its image area) while keeping it
    // inside the taller white frame.  It is then nudged toward the camera so
    // the photo/frame depth cannot occlude it.
    const marginOffset = new vec3(0, -cardSize * (isRemoteDrop ? 0.60 : 0.45), 0)
    const worldMarginOffset = cardRotation.multiplyVec3(marginOffset)
    // Keep the label on the camera-facing side of the white frame.  The
    // captured/remote photo is only a few millimetres in front of the backing;
    // placing the label at this depth prevents either renderer from occluding
    // it while it remains visually attached to the lower white strip.
    const textWorldPosition = cardPosition.add(worldMarginOffset).add(toCamera.uniformScale(isRemoteDrop ? 0.82 : 0.42))
    info.getTransform().setWorldPosition(textWorldPosition)
    info.getTransform().setWorldRotation(quat.lookAt(toCamera, new vec3(0, 1, 0)))
    // Do not inherit a thumbnail-sized scale from the photo.  This label is
    // laid out as an independent world-space object and receives an explicit
    // scale, so changing a Drop's photo size cannot make its metadata vanish.
    const labelWorldScale = isRemoteDrop ? 1.85 : 1.55
    info.getTransform().setWorldScale(new vec3(labelWorldScale, labelWorldScale, 1))
    info.enabled = true
    const text = info.createComponent("Component.Text") as Text
    text.text = this.formatDropInfo(distanceMeters, createdAt || new Date().toISOString())
    // Remote cards are rendered at world scale, so the previous 22px label
    // became almost unreadable in Preview.  Keep the local-Drop typography
    // unchanged and give remote metadata a readable size without changing its
    // position, layout rect, or attachment to the card.
    text.size = isRemoteDrop ? 64 : 52
    text.horizontalAlignment = HorizontalAlignment.Center
    text.verticalAlignment = VerticalAlignment.Center
    // A generous layout rect prevents the line from being clipped when a
    // distance/age string is longer than the default Text bounds.
    text.layoutRect = Rect.create(-16.0, 16.0, -2.0, 2.0)
    text.horizontalOverflow = HorizontalOverflow.Overflow
    text.verticalOverflow = VerticalOverflow.Overflow
    text.renderOrder = 3000
    text.depthTest = false
    text.twoSided = true
    text.blendMode = BlendMode.PremultipliedAlphaHardware
    // Both local and remote lines sit over their warm-white frame. Keep the
    // Text background disabled so no inherited black rectangle can obscure the
    // label; the frame itself is the readable backdrop for the dark text.
    if (text.backgroundSettings) text.backgroundSettings.enabled = false
    // The line sits over the warm white frame, so use the same dark ink as the
    // rest of the readable UI rather than white-on-white.
    text.textFill.color = new vec4(0.14, 0.10, 0.08, 1)
    ;(text as any).opacity = 1
    text.enabled = true
    this.dropInfoObjects.set(container, info)
    console.log("[DropInfoFix] text visible=true attached=" + container.name + " size=" + text.size + " worldScale=" + info.getTransform().getWorldScale().toString() + " inFront=true world=" + textWorldPosition.toString())
  }

  private formatDropInfo(distanceMeters?: number, createdAt?: string): string {
    const meters = Math.max(0, Math.round(Number(distanceMeters) || 0))
    const ageMs = Math.max(0, Date.now() - new Date(createdAt).getTime())
    const minutes = Math.floor(ageMs / 60000)
    let age = "now"
    if (minutes >= 1440) age = Math.floor(minutes / 1440) + "d ago"
    else if (minutes >= 60) age = Math.floor(minutes / 60) + "h ago"
    else if (minutes > 0) age = minutes + "m ago"
    return meters + "m · " + age
  }

  private createDemoFriendPolaroids(position: vec3, rotation: quat, photoScale: vec3): void {
    const offsets = [new vec3(-34, 5, -12), new vec3(30, 8, -20), new vec3(8, -3, -34)]
    offsets.forEach((offset, index) => {
      const parent = this.sceneObject.getParent()
      if (!parent) return
      const friend = parent.copySceneObject(this.sceneObject)
      friend.name = "Demo Friend Polaroid " + (index + 1)
      const scripts = friend.getComponents("Component.ScriptComponent") as ScriptComponent[]
      scripts.forEach((script) => script.enabled = false)
      const visual = friend.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (visual) {
        const material = visual.getMaterial(0).clone()
        material.mainPass.baseColor = new vec4(0.95, 0.95, 0.95, 1)
        material.mainPass.blendMode = BlendMode.Disabled
        visual.clearMaterials()
        visual.addMaterial(material)
      }
      friend.setParentPreserveWorldTransform(null)
      const transform = friend.getTransform()
      transform.setWorldPosition(position.add(offset))
      transform.setWorldRotation(rotation)
      transform.setWorldScale(new vec3(photoScale.x * 1.05, photoScale.y * 1.18, photoScale.z))
      this.createReactionButtons(friend)
    })
  }

  private createReactionButtons(anchor: SceneObject, dropId?: string, counts?: any): void {
    const parent = anchor.getParent()
    if (!parent) return
    const isRemoteDrop = !!dropId
    const panel = global.scene.createSceneObject("Emotion Panel Container " + (dropId || "local"))
    // Keep the panel a direct sibling of the photo. The photo is deliberately
    // scaled in world units, so placing the panel under the photo made it
    // inherit that scale and appear far below the Drop. Anchor it in the
    // unit-scale Drop container instead, using the actual photo dimensions to
    // place the bar immediately below the frame.
    const anchorWorldScale = anchor.getTransform().getWorldScale()
    const photoSize = Math.max(1, Math.abs(anchorWorldScale.x), Math.abs(anchorWorldScale.y))
    panel.setParent(parent)
    panel.enabled = false
    // Keep the reaction bar as a unit-scale sibling of the Drop, but give it
    // enough visual room to match the enlarged remote photo.  The button
    // colliders remain the existing per-button interactables.
    panel.getTransform().setLocalScale(new vec3(photoSize * (isRemoteDrop ? 1.34 : 1), photoSize * (isRemoteDrop ? 1.34 : 1), 1))
    panel.getTransform().setLocalRotation(quat.quatIdentity())
    positionReactionPanel(anchor, panel)
    const panelVisual = parent.copySceneObject(this.sceneObject)
    panelVisual.name = "Emotion Panel Background"
    panelVisual.setParent(panel)
    panelVisual.enabled = true
    panelVisual.getTransform().setLocalPosition(new vec3(0, 0, 0.5))
    panelVisual.getTransform().setLocalScale(new vec3(0.30, 0.11, 0.03))
    panelVisual.getComponents("Component.ScriptComponent").forEach((s: ScriptComponent) => s.enabled = false)
    const panelMesh = panelVisual.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    // The cloned shutter mesh is only a source for the panel hierarchy. Its
    // rectangular RenderMeshVisual created an extra square behind the rounded
    // reaction bar, so keep it disabled and render only the rounded background.
    if (panelMesh) { panelMesh.enabled = false }
    panelVisual.enabled = false
    const panelCollider = panelVisual.getComponent("Physics.ColliderComponent") as any
    if (panelCollider) panelCollider.enabled = false
    const roundedPanel = global.scene.createSceneObject("Emotion Panel Rounded Background")
    roundedPanel.setParent(panel)
    roundedPanel.getTransform().setLocalPosition(new vec3(0, 0, 0.45))
    const roundedVisual = roundedPanel.createComponent(RoundedRectangle.getTypeName()) as any
    roundedVisual.size = isRemoteDrop ? new vec2(1.56, 0.62) : new vec2(1.28, 0.47)
    roundedVisual.cornerRadius = isRemoteDrop ? 0.18 : 0.16
    roundedVisual.backgroundColor = new vec4(0.98, 0.96, 0.90, 1)
    roundedVisual.initialize()
    roundedPanel.enabled = true
    const reactions = ["❤️", "😂", "😮"]
    const panelButtons: SceneObject[] = []
    if (dropId) {
      // Keep the hierarchy active while the cloned Interactables are
      // registered, then hide the complete panel until its photo is selected.
      // This mirrors the working runtime-button setup and avoids registering
      // colliders under a disabled ancestor.
      panel.enabled = true
      reactions.forEach((emoji, index) => {
        const b = this.createRuntimeButton(panel, "Reaction " + emoji, new vec3((index - 1) * 0.32, 0, 0.65), new vec3(0.11, 0.11, 0.11), emoji, () => {
          // Close the complete panel immediately on selection, before any
          // persistence/animation work. Use the central path so the root,
          // colliders and InteractionManager registrations all close together.
          this.hideReactionPanel(anchor)
          if (this.reactedDrops.has(anchor)) {
            panel.enabled = false
            return
          }
          this.reactedDrops.add(anchor)
          console.log("[Reaction] pressed " + (emoji === "❤️" ? "love" : emoji === "😂" ? "funny" : "wow") + " drop=" + dropId)
          console.log("[ReactionFix] pressed: " + (emoji === "❤️" ? "love" : emoji === "😂" ? "funny" : "wow"))
          this.spawnReaction(emoji, anchor)
          const selectedTexture = emoji === "❤️" ? this.heartReactionTexture : emoji === "😂" ? this.laughReactionTexture : this.surpriseReactionTexture
          this.showReactionBadge(anchor, selectedTexture)
          panel.enabled = false
          const sync = (globalThis as any).__reactToDrop
          if (sync) sync(dropId, emoji === "❤️" ? "love" : emoji === "😂" ? "funny" : "wow")
        })
        b.enabled = false
        panelButtons.push(b)
      })
      panel.enabled = false
      this.reactionPanels.set(anchor, panelButtons)
      this.reactionPanelRoots.set(anchor, panel)
      // The photo's single selection handler (installed in
      // spawnNearbyDrop) is the only owner of panel visibility.  A second
      // listener here used to reopen the panel after the deselection handler
      // had just hidden it, making the panel appear stuck on screen.
      return
    }
    reactions.forEach((emoji, index) => {
      const button = parent.copySceneObject(this.sceneObject)
      button.name = "Reaction " + emoji
      const scripts = button.getComponents("Component.ScriptComponent") as ScriptComponent[]
      scripts.forEach((script) => script.enabled = false)
      const visual = button.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (visual) {
        const material = visual.getMaterial(0).clone()
        material.mainPass.baseColor = new vec4(1, 1, 1, 1)
        material.mainPass.blendMode = BlendMode.Disabled
        visual.clearMaterials()
        visual.addMaterial(material)
      }
      const label = button.createComponent("Component.Text") as Text
      label.text = emoji
      label.size = 28
      label.textFill.color = new vec4(1, 1, 1, 1)
      const angle = (index / reactions.length) * Math.PI * 2
      button.setParent(panel)
      button.enabled = !dropId
      button.getTransform().setLocalPosition(new vec3(Math.cos(angle) * (dropId ? 0.8 : 8), (dropId ? 0.7 : 9) + Math.sin(angle) * (dropId ? 0.35 : 3), 1))
      button.getTransform().setLocalScale(new vec3(dropId ? 0.18 : 0.45, dropId ? 0.18 : 0.45, dropId ? 0.18 : 0.45))
      const interactable = button.getComponent(Interactable.getTypeName()) as Interactable
      if (interactable) {
        interactable.enabled = true
        const manager = InteractionManager.getInstance()
        const reactionCollider = button.getComponent("Physics.ColliderComponent") as any
        if (manager.interactables.has(interactable)) manager.deregisterInteractable(interactable)
        interactable.colliders = reactionCollider ? [reactionCollider] as any : [] as any
        interactable.enabled = true
        manager.registerInteractable(interactable)
        const mapped = reactionCollider ? manager.getInteractableByCollider(reactionCollider) : null
        console.log("[ReactionDebug] " + emoji + " collider=" + (reactionCollider ? reactionCollider.getSceneObject().name : "null"))
        console.log("[ReactionDebug] " + emoji + " mapped=" + (mapped ? mapped.sceneObject.name : "null"))
        console.log("[ReactionDebug] " + emoji + " mappingOK=" + (mapped === interactable))
        const originalScale = button.getTransform().getLocalScale()
        interactable.onTriggerStart.add(() => {
          console.log("[ReactionDebug] DOWN emoji=" + emoji + " drop=" + (dropId || "local"))
          button.getTransform().setLocalScale(originalScale.uniformScale(1.2))
        })
        interactable.onTriggerEnd.add(() => {
          console.log("[ReactionDebug] UP emoji=" + emoji + " drop=" + (dropId || "local"))
          button.getTransform().setLocalScale(originalScale)
          this.spawnReaction(emoji, anchor)
          if (dropId) {
            const sync = (globalThis as any).__reactToDrop
            if (sync) sync(dropId, emoji)
          }
        })
      }
      this.reactionButtons.push(button)
      panelButtons.push(button)
    })
    if (dropId) {
      this.reactionPanels.set(anchor, panelButtons)
      const photoInteractable = anchor.getComponent(Interactable.getTypeName()) as Interactable
      // Panel visibility is controlled by the Drop selection handler above.
    }
  }

  private showReactionBadge(anchor: SceneObject, texture: Texture): void {
    if (!anchor || !texture) return
    const previous = this.reactionBadges.get(anchor)
    if (previous) previous.destroy()
    // Remove any badge left by an older preview/script instance so only the
    // current correctly-sized transparent badge can remain on the Polaroid.
    for (let i = anchor.getChildrenCount() - 1; i >= 0; i--) {
      const child = anchor.getChild(i)
      if (child && child.name === "Reaction Badge") child.destroy()
    }
    const badgeObject = global.scene.createSceneObject("Reaction Badge")
    badgeObject.setParent(anchor)
    // Badge coordinates are local to the Drop's scaled photo object; keep the
    // offset small so it sits on the photo's upper-right corner.
    // Keep the selected reaction attached to the photo's upper-right corner;
    // use a compact local offset so it does not float above the Polaroid.
    badgeObject.getTransform().setLocalPosition(new vec3(0.42, 0.45, 0.05))
    // Keep the badge anchored to the photo corner, but make it a little more
    // legible in world space without changing the Polaroid itself.
    // The persistent badge is the element that receives the enlarged visual;
    // keep the three panel buttons at their original compact size.
    // Persistent reaction badge on the photo corner: intentionally larger
    // than the compact panel icons so the selected reaction remains legible.
    // Use world scale derived from the Polaroid rather than local scale alone;
    // this prevents a tiny parent/container scale from cancelling the badge
    // enlargement at runtime.
    const anchorWorldScale = anchor.getTransform().getWorldScale()
    // The selected Drop is enlarged 2.5x before this callback runs.  Using
    // that enlarged world scale directly made the badge grow to hundreds of
    // centimetres and cover the whole view. Recover the photo's base size,
    // then size the badge as a bounded fraction of that base frame. The
    // bounds also keep local and remote badges readable without letting a
    // large remote card produce an oversized reaction.
    const selectionScale = this.enlargedDrop === anchor ? 2.5 : 1
    const basePhotoWorldSize = Math.max(anchorWorldScale.x, anchorWorldScale.y) / selectionScale
    // The previous 4.5 cm floor rendered as only a few pixels in Preview
    // (the PNG artwork occupies part of its transparent square). Raise the
    // floor to 9 cm and use a modest proportional term so the badge is about
    // twice as readable without ever returning to the full-screen size bug.
    const badgeWorldSize = Math.max(9.0, Math.min(16.0, basePhotoWorldSize * 0.42))
    const badgeRestScale = new vec3(badgeWorldSize, badgeWorldSize, 1)
    console.log("[ReactionBadge] anchorWorldScale=" + anchorWorldScale.toString() + " basePhotoWorldSize=" + basePhotoWorldSize + " badgeWorldSize=" + badgeWorldSize + " transparent corner badge")
    // Brief spatial zoom-in feedback when the reaction is selected, then
    // settle on the persistent badge size.
    // Start at a visible size immediately, then overshoot and settle so the
    // badge never spends a frame as an unreadably tiny icon.
    badgeObject.getTransform().setWorldScale(badgeRestScale.uniformScale(0.82))
    const badge = badgeObject.createComponent("Component.Image") as Image
    const material = this.capturedImage.getMaterial(0).clone()
    material.mainPass.baseTex = texture
    material.mainPass.baseColor = new vec4(1, 1, 1, 1)
    // Reaction PNGs are straight-alpha RGBA assets.  Use the same explicit
    // premultiplied-alpha path as the project's known-good Image icon helper
    // rather than the opaque Image.mat default.  This keeps transparent
    // pixels transparent even when the source material was used for an
    // opaque camera frame.
    material.mainPass.blendMode = BlendMode.PremultipliedAlphaAuto
    ;(material.mainPass as any).opacity = 1
    ;(material.mainPass as any).depthTest = false
    ;(material.mainPass as any).depthWrite = false
    const badgeSampler = (material.mainPass as any).samplers && (material.mainPass as any).samplers.baseTex
    if (badgeSampler) {
      badgeSampler.wrapU = WrapMode.ClampToEdge
      badgeSampler.wrapV = WrapMode.ClampToEdge
      badgeSampler.wrapW = WrapMode.ClampToEdge
    }
    // Replace the Image's default pass instead of appending a second pass.
    // A second inherited pass can render the PNG canvas as an opaque square
    // for some assets while the first pass still looks correct for others.
    badge.clearMaterials()
    badge.mainMaterial = material
    // Configure the active pass as well so the image is composited with the
    // same alpha mode as the material assigned above.
    badge.mainPass.baseTex = texture
    badge.mainPass.baseColor = new vec4(1, 1, 1, 1)
    badge.mainPass.blendMode = BlendMode.PremultipliedAlphaAuto
    ;(badge.mainPass as any).opacity = 1
    ;(badge.mainPass as any).depthTest = false
    ;(badge.mainPass as any).depthWrite = false
    const badgeImageSampler = (badge.mainPass as any).samplers && (badge.mainPass as any).samplers.baseTex
    if (badgeImageSampler) {
      badgeImageSampler.wrapU = WrapMode.ClampToEdge
      badgeImageSampler.wrapV = WrapMode.ClampToEdge
      badgeImageSampler.wrapW = WrapMode.ClampToEdge
    }
    badge.stretchMode = StretchMode.Fit
    badge.renderOrder = 240
    badge.enabled = true
    badgeObject.enabled = true
    console.log("[ReactionFix] persistent badge transparent=true worldScale=" + badgeRestScale.toString() + " boundedToBasePhoto=true sizeRange=9-16cm")
    this.reactionBadges.set(anchor, badgeObject)
    const zoomIn = this.createEvent("DelayedCallbackEvent")
    zoomIn.bind(() => {
      if (!badgeObject.enabled) return
      badgeObject.getTransform().setWorldScale(badgeRestScale.uniformScale(1.16))
      const settle = this.createEvent("DelayedCallbackEvent")
      settle.bind(() => {
        if (badgeObject.enabled) badgeObject.getTransform().setWorldScale(badgeRestScale)
      })
      settle.reset(0.16)
    })
    zoomIn.reset(0.06)
  }

  private spawnReaction(emoji: string, anchor: SceneObject): void {
    // Reactions are represented by the persistent asset badge attached to
    // the selected Polaroid. The old random Text-based burst created a large
    // detached system-emoji (the stray heart seen above the Drops), so it is
    // intentionally disabled.
    return
  }

  private createRuntimeButton(parent: SceneObject, name: string, position: vec3, scale: vec3, labelText: string, onPress: () => void): SceneObject {
    const button = parent.copySceneObject(this.sceneObject)
    button.name = name
    button.setParent(parent)
    // Keep the clone disabled while its copied shutter visuals are removed.
    // This prevents a source RoundedRectangle/Image from rendering for a frame
    // (or being recreated by its script) before the reaction icon is installed.
    button.enabled = false
    button.getTransform().setLocalPosition(position)
    button.getTransform().setLocalScale(scale)
    // The runtime button is cloned from the shutter only for its collider and
    // Interactable. Its inherited RenderMeshVisual is an opaque square and was
    // the white background visible behind the PNG reaction art. Keep the input
    // components, but disable every inherited render visual before adding the
    // transparent icon child.
    this.disableRenderVisuals(button)
    // The shutter source also carries the RoundedRectangle script that builds
    // its visual child. Disable copied visual scripts (while preserving the
    // button's Interactable) so no opaque source plate can sit behind only
    // some of the reaction PNGs. The actual icon Image below is the sole
    // rendered visual for each reaction button.
    const preservedInteractable = button.getComponent(Interactable.getTypeName()) as Interactable
    const disableCopiedVisualScripts = (object: SceneObject): void => {
      const localInteractable = object.getComponent(Interactable.getTypeName()) as Interactable
      const scripts = object.getComponents("Component.ScriptComponent") as ScriptComponent[]
      scripts.forEach((script) => {
        if (script !== preservedInteractable && script !== localInteractable) script.enabled = false
      })
      for (let i = 0; i < object.getChildrenCount(); i++) disableCopiedVisualScripts(object.getChild(i))
    }
    disableCopiedVisualScripts(button)
    // Do not try to identify copied visuals by name.  Older source revisions
    // used several different child names, which is why a white square could
    // return for only some reactions.  The root keeps the collider and
    // Interactable; every copied child is removed and one fresh Image child is
    // created below.
    this.removeCopiedVisualChildren(button)
    const label = button.createComponent("Component.Text") as Text
    label.text = labelText
    label.size = 28
    label.textFill.color = new vec4(1, 1, 1, 1)
    const reactionTexture = labelText === "❤️" ? this.heartReactionTexture : labelText === "😂" ? this.laughReactionTexture : labelText === "😮" ? this.surpriseReactionTexture : null
    // Never render system emoji glyphs; reactions use the supplied image assets.
    label.enabled = false
    if (reactionTexture) {
      const reactionName = labelText === "❤️" ? "love" : labelText === "😂" ? "funny" : "wow"
      console.log("[ReactionUI] asset assigned: " + reactionName)
      console.log("[ReactionFix] script texture=" + reactionName + " provided=true")
      const iconObject = global.scene.createSceneObject("Reaction Icon Visual " + labelText)
      iconObject.setParent(button)
      const image = iconObject.createComponent("Component.Image") as Image
      const buttonVisual = button.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      const sourceMaterial = this.displayMaterial || (this.capturedImage && this.capturedImage.getMaterial(0)) || (buttonVisual && buttonVisual.getMaterial(0))
      if (sourceMaterial) {
        const material = sourceMaterial.clone()
        material.mainPass.baseTex = reactionTexture
        material.mainPass.baseColor = new vec4(1, 1, 1, 1)
        // These PNGs have real alpha.  Match the project's known-good Image
        // icon path: an explicit premultiplied-alpha pass, with no opaque
        // shutter visual left in the button hierarchy.
        // Use the official Image material alpha path for every reaction
        // asset.  This keeps funny/wow transparent just like love.
        material.mainPass.blendMode = BlendMode.PremultipliedAlphaAuto
        ;(material.mainPass as any).opacity = 1
        ;(material.mainPass as any).depthTest = false
        ;(material.mainPass as any).depthWrite = false
        const iconSampler = (material.mainPass as any).samplers && (material.mainPass as any).samplers.baseTex
        if (iconSampler) {
          iconSampler.wrapU = WrapMode.ClampToEdge
          iconSampler.wrapV = WrapMode.ClampToEdge
          iconSampler.wrapW = WrapMode.ClampToEdge
        }
        // The icon must have exactly one material pass.  Appending to the
        // fresh Image can leave a default/opaque pass behind the PNG, which
        // is why only some reaction assets previously showed a square.
        image.clearMaterials()
        image.mainMaterial = material
        image.mainPass.baseTex = reactionTexture
        image.mainPass.baseColor = new vec4(1, 1, 1, 1)
        image.mainPass.blendMode = BlendMode.PremultipliedAlphaAuto
        ;(image.mainPass as any).opacity = 1
        ;(image.mainPass as any).depthTest = false
        ;(image.mainPass as any).depthWrite = false
        const imageSampler = (image.mainPass as any).samplers && (image.mainPass as any).samplers.baseTex
        if (imageSampler) {
          imageSampler.wrapU = WrapMode.ClampToEdge
          imageSampler.wrapV = WrapMode.ClampToEdge
          imageSampler.wrapW = WrapMode.ClampToEdge
        }
        image.stretchMode = StretchMode.Fit
        // The icon is a visual-only child in front of the shared panel.  It
        // has no collider, so it cannot intercept the root button input.
        image.renderOrder = 220
        image.enabled = true
        iconObject.enabled = true
        console.log("[ReactionFix] transparent child visual=" + reactionName + " blend=PremultipliedAlphaAuto materials=1")
      } else {
        console.warn("[ReactionUI] no source material for icon: " + labelText)
        iconObject.enabled = false
      }
      iconObject.getTransform().setLocalPosition(new vec3(0, 0, 0.9))
      // Keep the panel icons compact; the persistent badge above is the only
      // reaction visual intentionally enlarged.
      iconObject.getTransform().setLocalScale(new vec3(2.50, 2.50, 1))
      image.renderOrder = 220
      console.log("[ReactionFix] icon visible: " + reactionName)
    } else if (labelText === "❤️" || labelText === "😂" || labelText === "😮") {
      console.warn("[ReactionUI] missing asset for " + (labelText === "❤️" ? "love" : labelText === "😂" ? "funny" : "wow"))
    }
    const interactable = button.getComponent(Interactable.getTypeName()) as Interactable
    const manager = InteractionManager.getInstance()
    const colliders = button.getComponents("Physics.ColliderComponent") as any[]
    const collider = colliders.length > 0 ? colliders[0] : null
    if (interactable) {
      const scripts = button.getComponents("Component.ScriptComponent") as ScriptComponent[]
      scripts.forEach((s) => { if (s !== interactable) s.enabled = false })
      interactable.targetingMode = 3
      // Each reaction button owns one hit-area collider.  Keep the cloned
      // collider on this button, disable any extras, and size the hit area to
      // the icon so the visible target and input target stay aligned.
      colliders.forEach((c) => c.enabled = c === collider)
      if (collider) {
        const shape = Shape.createBoxShape()
        shape.size = new vec3(2.5, 2.5, 0.2)
        collider.shape = shape
        collider.enabled = true
      }
      // Remove any auto-registration created by copySceneObject before
      // assigning this button's final collider. This is the same ordering SIK
      // expects: deregister -> assign colliders -> enable -> register.
      if (manager.interactables.has(interactable)) manager.deregisterInteractable(interactable)
      interactable.colliders = collider ? [collider] as any : [] as any
      interactable.enabled = true
      manager.registerInteractable(interactable)
      console.log("[ReactionFix] interactable registered: " + labelText)
      const mapped = collider ? manager.getInteractableByCollider(collider) : null
      console.log("[ReactionDebug] " + labelText + " mappingOK=" + (mapped === interactable))
      const original = button.getTransform().getLocalScale()
      interactable.onTriggerStart.add((event: any) => {
        if (event && event.stopPropagation) event.stopPropagation()
        console.log("[ReactionDebug] DOWN " + labelText)
        button.getTransform().setLocalScale(original.uniformScale(1.15))
      })
      interactable.onTriggerEnd.add((event: any) => {
        if (event && event.stopPropagation) event.stopPropagation()
        button.getTransform().setLocalScale(original)
        console.log("[ReactionDebug] UP " + labelText)
        onPress()
      })
    }
    // Enable only after all inherited renderers/scripts have been disabled and
    // the new input mapping + icon visual are ready.
    button.enabled = true
    return button
  }

  private retryPhoto(): void {
    this.capturedImage.enabled = false
    this.capturedImage.getSceneObject().setParent(this.sceneObject.getParent())
    if (this.livePreviewPanel) {
      this.livePreviewPanel.enabled = true
      const previewImage = this.livePreviewPanel.getComponent("Component.Image") as Image
      if (previewImage) previewImage.enabled = true
    }
    this.setReviewControls(false)
    this.sceneObject.enabled = true
    this.interactable.enabled = true
  }
}
