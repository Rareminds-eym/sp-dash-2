'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Eye, Loader2, Palette, Pencil, Trash2, Upload } from 'lucide-react'
import {
    AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PageLoader } from '@/components/ui/page-loader'
import { useToast } from '@/hooks/use-toast'
import {
    deleteCertificateTemplate, loadCertificateTemplates, publishCertificateTemplate, renameCertificateTemplate,
} from '@/lib/certificates/course-certificate-api'
import { CertificatePreview } from './course-management/CourseCertificateDialog'
import { CertificateUsageDialog } from './course-management/CertificateUsageDialog'
import { UploadCertificateDialog } from './course-management/UploadCertificateDialog'

const SAMPLE_COURSE = { name: 'Sample Course', type: 'course' }
const STATUS = {
    draft: { label: 'Draft', variant: 'outline' },
    published: { label: 'Published', variant: 'default' },
}

/** Every certificate design: upload new ones, preview, publish, edit drafts, rename, see where each is used, delete unused ones. */
export default function CertificateDesignsPage() {
    const { toast } = useToast()
    const [templates, setTemplates] = useState(null)
    const [loadError, setLoadError] = useState('')
    const [loadAttempt, setLoadAttempt] = useState(0)
    const [uploadOpen, setUploadOpen] = useState(false)
    const [previewing, setPreviewing] = useState(null)
    const [publishingId, setPublishingId] = useState(null)
    const [usage, setUsage] = useState(null) // { template, blocked }
    const [editing, setEditing] = useState(null) // the draft open in the edit form
    const [renaming, setRenaming] = useState(null) // { template, name }
    const [deleting, setDeleting] = useState(null) // the design waiting for confirmation
    const [busy, setBusy] = useState(false) // renaming or deleting

    useEffect(() => {
        const controller = new AbortController()
        setTemplates(null)
        setLoadError('')
        loadCertificateTemplates(controller.signal)
            .then((loaded) => { if (!controller.signal.aborted) setTemplates(loaded.templates) })
            .catch((error) => { if (!controller.signal.aborted) setLoadError(error.message) })
        return () => controller.abort()
    }, [loadAttempt])

    const reload = () => setLoadAttempt((attempt) => attempt + 1)
    // While the list reloads it is null: skip the change, the reload brings the saved designs anyway.
    const update = (id, change) => setTemplates((current) => current?.map((item) => (item.id === id ? { ...item, ...change } : item)) ?? null)
    const failed = (error) => toast({ title: 'Error', description: error.message, variant: 'destructive' })

    const publish = async (template) => {
        setPublishingId(template.id)
        try {
            await publishCertificateTemplate(template.id)
            update(template.id, { status: 'published' })
            toast({ title: 'Success!', description: `"${template.name}" is published and can now be chosen for courses.` })
        } catch (error) {
            failed(error)
        } finally {
            setPublishingId(null)
        }
    }

    const rename = async () => {
        const name = renaming.name.trim()
        setBusy(true)
        try {
            await renameCertificateTemplate(renaming.template.id, name)
            update(renaming.template.id, { name })
            toast({ title: 'Success!', description: `Renamed to "${name}".` })
            setRenaming(null)
        } catch (error) {
            failed(error)
        } finally {
            setBusy(false)
        }
    }

    const remove = async () => {
        const template = deleting
        setBusy(true)
        try {
            await deleteCertificateTemplate(template.id)
            setTemplates((current) => current?.filter((item) => item.id !== template.id) ?? null)
            toast({ title: 'Success!', description: `"${template.name}" was deleted.` })
        } catch (error) {
            if (error.usage) setUsage({ template, blocked: true })
            else failed(error)
        } finally {
            setBusy(false)
            setDeleting(null)
        }
    }

    let content
    if (loadError) {
        content = (
            <div className="flex flex-col items-center gap-3 py-16">
                <p role="alert" className="text-center text-sm text-red-600">{loadError}</p>
                <Button variant="outline" onClick={reload}>Retry</Button>
            </div>
        )
    } else if (!templates) {
        content = <PageLoader message="Loading certificate designs..." />
    } else if (!templates.length) {
        content = (
            <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                No certificate designs yet. Upload one to get started.
            </p>
        )
    } else {
        content = (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {templates.map((template) => (
                    <li key={template.id} className="flex flex-col gap-3 rounded-lg border p-4">
                        <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-1">
                                <h3 className="min-w-0 break-words font-medium">{template.name}</h3>
                                <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0"
                                    onClick={() => (template.status === 'draft' ? setEditing(template) : setRenaming({ template, name: template.name }))}
                                    aria-label={`${template.status === 'draft' ? 'Edit' : 'Rename'} ${template.name}`}>
                                    <Pencil className="h-3 w-3" />
                                </Button>
                            </div>
                            <Badge variant={STATUS[template.status].variant}>{STATUS[template.status].label}</Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">
                            <p>{template.width} × {template.height} px</p>
                            {template.usedBy ? (
                                <button type="button" onClick={() => setUsage({ template, blocked: false })}
                                    className="rounded font-medium text-primary underline focus:outline-none focus-visible:ring-2">
                                    Used by {template.usedBy} certificate setting{template.usedBy === 1 ? '' : 's'}
                                </button>
                            ) : (
                                <p>Not used by any course or default</p>
                            )}
                        </div>
                        <div className="mt-auto flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" onClick={() => setPreviewing(template)} aria-label={`Preview ${template.name}`}>
                                <Eye className="h-4 w-4 mr-1" /> Preview
                            </Button>
                            {template.status === 'draft' && (
                                <Button size="sm" onClick={() => publish(template)} disabled={publishingId === template.id}>
                                    {publishingId === template.id && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Publish
                                </Button>
                            )}
                            <Button variant="outline" size="sm" onClick={() => setDeleting(template)} aria-label={`Delete ${template.name}`}
                                className="text-red-600 hover:text-red-700">
                                <Trash2 className="h-4 w-4 mr-1" /> Delete
                            </Button>
                        </div>
                    </li>
                ))}
            </ul>
        )
    }

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                    <div className="rounded-lg bg-blue-100 p-2 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                        <Palette className="h-6 w-6" />
                    </div>
                    <div>
                        <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Certificate Designs</h2>
                        <p className="text-sm text-muted-foreground">
                            Uploaded designs start as drafts. Publish a design to choose it for courses and defaults.
                        </p>
                    </div>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" asChild>
                        <Link href="/course-management/certificates">
                            <ArrowLeft className="h-4 w-4 mr-2" />
                            Default Certificates
                        </Link>
                    </Button>
                    <Button onClick={() => setUploadOpen(true)}>
                        <Upload className="h-4 w-4 mr-2" />
                        Upload Design
                    </Button>
                </div>
            </div>

            {content}

            {/* Mounted only while open, so every upload starts empty. */}
            {uploadOpen && (
                <UploadCertificateDialog open onOpenChange={setUploadOpen} onUploaded={() => { setUploadOpen(false); reload() }} />
            )}

            {editing && (
                <UploadCertificateDialog open template={editing} onOpenChange={(open) => { if (!open) setEditing(null) }}
                    onUploaded={() => { setEditing(null); reload() }} />
            )}

            {usage && <CertificateUsageDialog template={usage.template} blocked={usage.blocked} onClose={() => setUsage(null)} />}

            <Dialog open={Boolean(previewing)} onOpenChange={(open) => { if (!open) setPreviewing(null) }}>
                <DialogContent className="max-h-[95vh] max-w-4xl overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{previewing?.name}</DialogTitle>
                        <DialogDescription>Shown with sample details.</DialogDescription>
                    </DialogHeader>
                    {previewing && (
                        // The whole certificate fits on the screen: 9rem is the popup's own heading and padding.
                        <div className="mx-auto w-full" style={{ maxWidth: `calc((95vh - 9rem) * ${previewing.width / previewing.height})` }}>
                            <CertificatePreview key={previewing.id} template={previewing} course={SAMPLE_COURSE} />
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            <Dialog open={Boolean(renaming)} onOpenChange={(open) => { if (!open && !busy) setRenaming(null) }}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle>Rename design</DialogTitle>
                        <DialogDescription>Only the name can change. To change the size, upload a new design.</DialogDescription>
                    </DialogHeader>
                    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); rename() }}>
                        <div className="space-y-1">
                            <Label htmlFor="rename-design">Name</Label>
                            <Input id="rename-design" value={renaming?.name ?? ''} maxLength={120} disabled={busy}
                                onChange={(event) => setRenaming((current) => ({ ...current, name: event.target.value }))} />
                        </div>
                        <DialogFooter className="flex-col gap-2 sm:flex-row">
                            <Button type="button" variant="outline" onClick={() => setRenaming(null)} disabled={busy}>Cancel</Button>
                            <Button type="submit" disabled={busy || !renaming?.name.trim() || renaming?.name.trim() === renaming?.template.name}>
                                {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !busy) setDeleting(null) }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete &quot;{deleting?.name}&quot;?</AlertDialogTitle>
                        <AlertDialogDescription>This design will be removed. This cannot be undone.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                        <Button variant="destructive" onClick={remove} disabled={busy}>
                            {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Delete
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
