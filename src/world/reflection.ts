import * as T from 'three'

// Mirror the observer about the mean water plane. Moving the near plane
// onto that interface keeps submerged hulls out of the reflection.
export class Reflection {
  readonly projection = new T.Matrix4()
  readonly target = new T.WebGLRenderTarget(768, 432, { depthBuffer: true })
  readonly active = { value: 0 }
  private camera = new T.PerspectiveCamera()
  private aim = new T.Vector3()
  private plane = new T.Plane()
  private clip = new T.Vector4()
  private corner = new T.Vector4()
  draw(renderer: T.WebGLRenderer, scene: T.Scene, sea: T.Mesh, eye: T.Camera) {
    const cam = this.camera
    eye.getWorldDirection(this.aim)
    this.active.value = 1 - T.MathUtils.smoothstep(-this.aim.y, 0.81, 0.94)
    if (this.active.value === 0) return
    cam.position.copy(eye.position)
    cam.position.y *= -1
    this.aim.y *= -1
    this.aim.add(cam.position)
    cam.up.set(0, 1, 0).applyQuaternion(eye.quaternion)
    cam.up.y *= -1
    cam.lookAt(this.aim)
    cam.updateMatrixWorld()
    cam.projectionMatrix.copy(eye.projectionMatrix)
    this.projection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    const plane = this.plane.setComponents(0, 1, 0, 0.016).applyMatrix4(cam.matrixWorldInverse)
    const n = plane.normal
    const clip = this.clip.set(n.x, n.y, n.z, plane.constant)
    const q = this.corner.set(Math.sign(n.x), Math.sign(n.y), 1, 1).applyMatrix4(eye.projectionMatrixInverse)
    clip.multiplyScalar(2 / clip.dot(q))
    const e = cam.projectionMatrix.elements
    e[2] = clip.x
    e[6] = clip.y
    e[10] = clip.z + 1
    e[14] = clip.w
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    const prev = renderer.getRenderTarget()
    sea.visible = false
    try {
      renderer.setRenderTarget(this.target)
      renderer.render(scene, cam)
    } finally {
      sea.visible = true
      renderer.setRenderTarget(prev)
    }
  }
}
