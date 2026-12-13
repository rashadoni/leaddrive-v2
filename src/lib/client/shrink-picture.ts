/**
 * A photo from a phone is 4–12 MB and nobody needs its 4000 pixels in a conversation: make it smaller in the
 * browser before it is sent. Anything that cannot be read, is already small or would not get lighter goes as it is;
 * a GIF keeps its movement.
 */
const WORTH_SHRINKING = 600 * 1024

export async function shrinkPicture(file: File, maxSide: number): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < WORTH_SHRINKING || typeof createImageBitmap !== "function") return file
  try {
    const picture = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(picture.width, picture.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(picture.width * scale)
    canvas.height = Math.round(picture.height * scale)
    const context = canvas.getContext("2d")
    if (!context) return file
    // JPEG knows no transparency: a logo on nothing would turn black.
    context.fillStyle = "#fff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(picture, 0, 0, canvas.width, canvas.height)
    picture.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" })
  } catch {
    return file
  }
}
