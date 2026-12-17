'use client'

import { useMemo, useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { uploadCertificateTemplate } from '@/lib/certificates/course-certificate-api'
import { designImageUrl, imageFiles, linkedImageProblem, linkImages, PLACEHOLDERS, templateProblems } from '@/lib/certificates/template-safety'
import { toDataUrl, toWebp } from '@/lib/certificates/webp'
import { CertificatePreview } from './CourseCertificateDialog'

const SAMPLE_COURSE = { name: 'Sample Course', type: 'course' }
const validSize = (value) => Number.isInteger(Number(value)) && Number(value) >= 100 && Number(value) <= 8000

/**
 * Upload a certificate design: an HTML file plus the images it uses. The design is checked and previewed here,
 * checked again by the server, and saved as a draft.
 */
export function UploadCertificateDialog({ open, onOpenChange, onUploaded }) {
    const { toast } = useToast()
    const [name, setName] = useState('')
    const [width, setWidth] = useState('1123')
    const [height, setHeight] = useState('794')
    const [html, setHtml] = useState(null) // { fileName, text }
    const [images, setImages] = useState(new Map()) // file name -> { blob, dataUrl, previewId }
    const [converting, setConverting] = useState(false)
    const [serverProblems, setServerProblems] = useState([])
    const [uploading, setUploading] = useState(false)
    const latestHtml = useRef(null) // the file chosen last: an older read that finishes later is ignored

    // The design as it will be saved, with stand-in image ids; the preview swaps them for the pictures themselves.
    const design = useMemo(() => {
        if (!html) return null
        const linked = linkImages(html.text, new Map([...images].map(([fileName, image]) => [fileName, image.previewId])))
        const used = imageFiles(html.text)
        let preview = linked
        for (const image of images.values()) preview = preview.replaceAll(designImageUrl(image.previewId), image.dataUrl)
        const problems = [linkedImageProblem(html.text), ...templateProblems(linked)].filter(Boolean)
        return { problems, unused: [...images.keys()].filter((fileName) => !used.includes(fileName)), preview }
    }, [html, images])

    const sizeValid = validSize(width) && validSize(height)
    const canUpload = name.trim() && design && !design.problems.length && sizeValid && !converting && !uploading

    const chooseHtml = async (file) => {
        latestHtml.current = file
        setServerProblems([])
        if (!file) return setHtml(null)
        try {
            const text = await file.text()
            if (latestHtml.current === file) setHtml({ fileName: file.name, text })
        } catch {
            if (latestHtml.current !== file) return
            setHtml(null)
            toast({ title: 'Error', description: `"${file.name}" could not be read. Please choose it again.`, variant: 'destructive' })
        }
    }

    const addImages = async (files) => {
        setConverting(true)
        setServerProblems([])
        // One image at a time, so large pictures are not all held in memory together. An image that fails is
        // reported and the others are still added.
        const added = []
        const failed = []
        for (const file of files) {
            try {
                const blob = await toWebp(file)
                added.push([file.name, { blob, dataUrl: await toDataUrl(blob), previewId: crypto.randomUUID() }])
            } catch (error) {
                failed.push(error.message)
            }
        }
        setImages((current) => new Map([...current, ...added])) // a file with the same name replaces the old one
        if (failed.length) toast({ title: 'Error', description: failed.join(' '), variant: 'destructive' })
        setConverting(false)
    }

    const removeImage = (fileName) => setImages((current) => {
        const next = new Map(current)
        next.delete(fileName)
        return next
    })

    const upload = async () => {
        setUploading(true)
        setServerProblems([])
        try {
            const form = new FormData()
            form.append('name', name.trim())
            form.append('width', width)
            form.append('height', height)
            form.append('html', html.text)
            for (const [fileName, image] of images) if (!design.unused.includes(fileName)) form.append('images', image.blob, fileName)
            await uploadCertificateTemplate(form)
            toast({ title: 'Success!', description: `"${name.trim()}" was saved as a draft. Publish it to use it.` })
            onUploaded()
        } catch (error) {
            setServerProblems(error.problems ?? [])
            toast({ title: 'Error', description: error.message, variant: 'destructive' })
        } finally {
            setUploading(false)
        }
    }

    const problems = [...(design?.problems ?? []), ...serverProblems.filter((problem) => !design?.problems.includes(problem))]

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!uploading) onOpenChange(next) }}>
            <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Upload Certificate Design</DialogTitle>
                    <DialogDescription>
                        Add the design&apos;s HTML file and the images it uses. Use the image file names in the HTML,
                        e.g. <code>&lt;img src=&quot;logo.png&quot;&gt;</code>.
                    </DialogDescription>
                </DialogHeader>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="min-w-0 space-y-4">
                        <div className="space-y-1">
                            <Label htmlFor="design-name">Name</Label>
                            <Input id="design-name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} disabled={uploading} />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <Label htmlFor="design-width">Width (px)</Label>
                                <Input id="design-width" type="number" min={100} max={8000} value={width} onChange={(event) => setWidth(event.target.value)} disabled={uploading} />
                            </div>
                            <div className="space-y-1">
                                <Label htmlFor="design-height">Height (px)</Label>
                                <Input id="design-height" type="number" min={100} max={8000} value={height} onChange={(event) => setHeight(event.target.value)} disabled={uploading} />
                            </div>
                        </div>
                        {!sizeValid && <p className="text-xs text-red-600">Width and height must be whole numbers from 100 to 8000.</p>}
                        <div className="space-y-1">
                            <Label htmlFor="design-html">HTML file</Label>
                            <Input id="design-html" type="file" accept=".html,.htm,text/html" disabled={uploading}
                                onChange={(event) => chooseHtml(event.target.files?.[0])} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="design-images">Images (PNG, JPG, WebP or SVG, up to 2 MB each)</Label>
                            <Input id="design-images" type="file" multiple accept="image/png,image/jpeg,image/webp,image/svg+xml"
                                disabled={uploading || converting}
                                onChange={(event) => { addImages([...event.target.files]); event.target.value = '' }} />
                            {converting && (
                                <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                                    <Loader2 className="h-3 w-3 animate-spin" /> Preparing images...
                                </p>
                            )}
                            {images.size > 0 && (
                                <ul className="flex flex-wrap gap-2 pt-1">
                                    {[...images.keys()].map((fileName) => (
                                        <li key={fileName} className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
                                            {fileName}{design?.unused.includes(fileName) ? ' (not used)' : ''}
                                            <button type="button" onClick={() => removeImage(fileName)} disabled={uploading}
                                                aria-label={`Remove ${fileName}`} className="rounded text-muted-foreground hover:text-foreground focus:outline-none focus-visible:ring-2">
                                                <X className="h-3 w-3" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        <details className="text-xs text-muted-foreground">
                            <summary className="cursor-pointer">Placeholders you can use</summary>
                            <p className="pt-1">{PLACEHOLDERS.filter((known) => known !== 'base_url').map((known) => `{{${known}}}`).join(', ')}</p>
                        </details>
                    </div>

                    <div className="min-w-0 space-y-2">
                        <p className="text-sm font-medium">Preview</p>
                        {problems.length > 0 ? (
                            <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                                <p className="font-medium">Fix these before uploading:</p>
                                <ul className="list-disc space-y-1 pl-5 pt-2">
                                    {problems.map((problem) => <li key={problem}>{problem}</li>)}
                                </ul>
                            </div>
                        ) : design && sizeValid ? (
                            <>
                                <CertificatePreview
                                    template={{ name: name || 'design', width: Number(width), height: Number(height), labels: {}, html_template: design.preview }}
                                    course={SAMPLE_COURSE}
                                />
                                <p className="text-xs text-muted-foreground">Shown with sample details.</p>
                            </>
                        ) : (
                            <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                                Choose an HTML file to see the design.
                            </p>
                        )}
                    </div>
                </div>

                <DialogFooter className="flex-col gap-2 sm:flex-row">
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={uploading}>Cancel</Button>
                    <Button onClick={upload} disabled={!canUpload}>
                        {uploading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                        {uploading ? 'Uploading...' : 'Upload as draft'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
