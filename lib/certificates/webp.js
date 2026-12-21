// Larger pictures can freeze the tab while converting. 8000 px is also the largest design size.
const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_SIDE = 8000
// What the server keeps for each design image (MAX_IMAGE_BYTES in app/api/certificates/templates/route.js).
const MAX_SAVED_BYTES = 2 * 1024 * 1024

/**
 * Converts an image file to WebP in the browser, so every design image is stored the same small, safe way.
 * An SVG becomes a flat picture at its own size, which also drops anything that could run inside it.
 * Every limit is checked here, when the image is added, so the admin never finds out only at upload.
 */
export async function toWebp(file) {
    if (file.size > MAX_FILE_BYTES) throw new Error(`"${file.name}" is larger than 20 MB. Please use a smaller image.`)
    const url = URL.createObjectURL(file)
    try {
        const image = new Image()
        image.src = url
        await image.decode().catch(() => { throw new Error(`"${file.name}" could not be read as an image.`) })
        if (!image.naturalWidth || !image.naturalHeight) throw new Error(`"${file.name}" has no size. Give the SVG a width and height.`)
        if (image.naturalWidth > MAX_SIDE || image.naturalHeight > MAX_SIDE) {
            throw new Error(`"${file.name}" is larger than ${MAX_SIDE} pixels on a side. Please use a smaller image.`)
        }
        const blob = file.type === 'image/webp' ? file : await draw(image, file.name)
        if (blob.size > MAX_SAVED_BYTES) throw new Error(`"${file.name}" is larger than 2 MB as WebP. Please use a smaller image.`)
        return blob
    } finally {
        URL.revokeObjectURL(url)
    }
}

/** Draws the decoded image onto a canvas and saves it as WebP. */
async function draw(image, name) {
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d').drawImage(image, 0, 0)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9))
    // No picture at all: the browser could not draw one this large.
    if (!blob) throw new Error(`"${name}" is too large to convert. Please use a smaller image.`)
    // Browsers that cannot write WebP (older Safari) quietly give PNG instead.
    if (blob.type !== 'image/webp') throw new Error('This browser cannot convert images to WebP. Please use Chrome or Edge, or add .webp files.')
    return blob
}

/** The image as a data: address, for the preview before anything is uploaded. */
export const toDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('The image could not be read.'))
    reader.readAsDataURL(blob)
})
