'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Eye, Loader2, Palette, Upload } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PageLoader } from '@/components/ui/page-loader'
import { useToast } from '@/hooks/use-toast'
import { loadCertificateTemplates, setCertificateTemplateStatus } from '@/lib/certificates/course-certificate-api'
import { CertificatePreview } from './course-management/CourseCertificateDialog'
import { UploadCertificateDialog } from './course-management/UploadCertificateDialog'

const SAMPLE_COURSE = { name: 'Sample Course', type: 'course' }
const STATUS = {
    draft: { label: 'Draft', variant: 'outline' },
    published: { label: 'Published', variant: 'default' },
    retired: { label: 'Retired', variant: 'secondary' },
}

/** Every certificate design: upload new ones, preview them, publish them for use, retire unused ones. */
export default function CertificateDesignsPage() {
    const { toast } = useToast()
    const [templates, setTemplates] = useState(null)
    const [loadError, setLoadError] = useState('')
    const [loadAttempt, setLoadAttempt] = useState(0)
    const [uploadOpen, setUploadOpen] = useState(false)
    const [previewing, setPreviewing] = useState(null)
    const [changingId, setChangingId] = useState(null)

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

    const changeStatus = async (template, status) => {
        setChangingId(template.id)
        try {
            await setCertificateTemplateStatus(template.id, status)
            setTemplates((current) => current.map((item) => (item.id === template.id ? { ...item, status } : item)))
            toast({ title: 'Success!', description: `"${template.name}" is now ${STATUS[status].label.toLowerCase()}.` })
        } catch (error) {
            toast({ title: 'Error', description: error.message, variant: 'destructive' })
        } finally {
            setChangingId(null)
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
                {templates.map((template) => {
                    const busy = changingId === template.id
                    return (
                        <li key={template.id} className="flex flex-col gap-3 rounded-lg border p-4">
                            <div className="flex items-start justify-between gap-2">
                                <h3 className="min-w-0 break-words font-medium">{template.name}</h3>
                                <Badge variant={STATUS[template.status].variant}>{STATUS[template.status].label}</Badge>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                {template.width} × {template.height} px · Used by {template.usedBy} certificate setting{template.usedBy === 1 ? '' : 's'}
                            </p>
                            <div className="mt-auto flex flex-wrap gap-2">
                                <Button variant="outline" size="sm" onClick={() => setPreviewing(template)} aria-label={`Preview ${template.name}`}>
                                    <Eye className="h-4 w-4 mr-1" /> Preview
                                </Button>
                                {template.status !== 'published' && (
                                    <Button size="sm" onClick={() => changeStatus(template, 'published')} disabled={busy}>
                                        {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Publish
                                    </Button>
                                )}
                                {template.status === 'published' && (
                                    <Button variant="outline" size="sm" onClick={() => changeStatus(template, 'retired')} disabled={busy}>
                                        {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Retire
                                    </Button>
                                )}
                            </div>
                        </li>
                    )
                })}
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
                <UploadCertificateDialog
                    open
                    onOpenChange={setUploadOpen}
                    onUploaded={() => { setUploadOpen(false); reload() }}
                />
            )}

            <Dialog open={Boolean(previewing)} onOpenChange={(open) => { if (!open) setPreviewing(null) }}>
                <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{previewing?.name}</DialogTitle>
                        <DialogDescription>Shown with sample details.</DialogDescription>
                    </DialogHeader>
                    {previewing && <CertificatePreview key={previewing.id} template={previewing} course={SAMPLE_COURSE} />}
                </DialogContent>
            </Dialog>
        </div>
    )
}
