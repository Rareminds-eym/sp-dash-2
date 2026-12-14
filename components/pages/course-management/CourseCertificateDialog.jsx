import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Eye, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { EVERYONE, LEARNER_GROUPS, fallbackFor, previewHtml } from '@/lib/certificates/course-certificate'
import { loadCourseCertificate, saveCourseCertificate } from '@/lib/certificates/course-certificate-api'

const USE_DEFAULT = 'default'

/** The design at its real size, scaled down to the space available. */
export function CertificatePreview({ template, course }) {
    const boxRef = useRef(null)
    const [scale, setScale] = useState(0)
    const [loaded, setLoaded] = useState(false)

    useEffect(() => {
        const box = boxRef.current
        const observer = new ResizeObserver(() => setScale(box.clientWidth / template.width))
        observer.observe(box)
        return () => observer.disconnect()
    }, [template.width])

    return (
        <div
            ref={boxRef}
            className="relative w-full overflow-hidden rounded-md border bg-white"
            style={{ aspectRatio: `${template.width} / ${template.height}` }}
        >
            {/* An empty sandbox blocks scripts, forms, links and any access to this page. */}
            <iframe
                title={`Preview of ${template.name}`}
                sandbox=""
                tabIndex={-1}
                srcDoc={previewHtml(template, course)}
                onLoad={() => setLoaded(true)}
                className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
                style={{ width: template.width, height: template.height, transform: `scale(${scale})` }}
            />
            {/* The design's fonts and images can take a few seconds the first time. */}
            {!loaded && (
                <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 bg-white text-sm text-slate-500">
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Loading preview...
                </div>
            )}
        </div>
    )
}

export function CourseCertificateDialog({ course, open, onOpenChange }) {
    const { toast } = useToast()
    const [data, setData] = useState(null)
    const [loadError, setLoadError] = useState('')
    const [loadAttempt, setLoadAttempt] = useState(0)
    const [rules, setRules] = useState({})
    const [previewGroup, setPreviewGroup] = useState(EVERYONE)
    const [saving, setSaving] = useState(false)
    const courseId = open ? course?.id : null

    useEffect(() => {
        if (!courseId) return undefined
        const controller = new AbortController()
        setData(null)
        setLoadError('')
        setRules({})
        setPreviewGroup(EVERYONE)
        loadCourseCertificate(courseId, controller.signal)
            .then((loaded) => {
                if (controller.signal.aborted) return
                setData(loaded)
                setRules(loaded.courseRules)
            })
            .catch((error) => {
                if (!controller.signal.aborted) setLoadError(error.message)
            })
        return () => controller.abort()
    }, [courseId, loadAttempt])

    if (!course) return null

    const templateById = new Map((data?.templates ?? []).map((template) => [template.id, template]))
    const groups = [{ value: EVERYONE, label: 'Everyone' }, ...LEARNER_GROUPS]
    const changes = data
        ? groups.filter(({ value }) => (rules[value] ?? null) !== (data.courseRules[value] ?? null))
            .map(({ value }) => ({ group: value, templateId: rules[value] ?? null }))
        : []

    const templateFor = (group) => templateById.get(rules[group] ?? fallbackFor(group, rules, data.defaultRules).templateId)
    const defaultLabel = (group) => {
        // The Everyone default is chosen on the Default Certificates page, so no design name is shown for it here.
        if (group === EVERYONE) return 'Default'
        const { templateId, source } = fallbackFor(group, rules, data.defaultRules)
        const name = templateById.get(templateId)?.name ?? 'No certificate'
        return source === 'course' ? `Same as Everyone: ${name}` : `Default: ${name}`
    }

    const choose = (group, value) => {
        setRules((current) => ({ ...current, [group]: value === USE_DEFAULT ? null : value }))
        setPreviewGroup(group)
    }

    const save = async () => {
        setSaving(true)
        try {
            await saveCourseCertificate(course.id, changes)
            toast({ title: 'Success!', description: 'Certificate updated for this course.' })
            onOpenChange(false)
        } catch (error) {
            toast({
                title: 'Error',
                description: error.message,
                variant: 'destructive',
            })
        } finally {
            setSaving(false)
        }
    }

    const renderRow = ({ value: group, label }) => (
        <div key={group} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
            <span className="text-sm font-medium sm:w-32 sm:shrink-0">{label}</span>
            <div className="flex min-w-0 flex-1 items-center gap-2">
                <Select value={rules[group] ?? USE_DEFAULT} onValueChange={(value) => choose(group, value)} disabled={saving}>
                    <SelectTrigger aria-label={`Certificate for ${label}`} className="min-w-0 flex-1">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={USE_DEFAULT}>{defaultLabel(group)}</SelectItem>
                        {data.templates
                            .filter((template) => template.status === 'published' || template.id === rules[group])
                            .map((template) => (
                                <SelectItem key={template.id} value={template.id}>
                                    {template.name}{template.status === 'published' ? '' : ' (retired)'}
                                </SelectItem>
                            ))}
                    </SelectContent>
                </Select>
                <Button
                    type="button"
                    variant={previewGroup === group ? 'secondary' : 'ghost'}
                    size="icon"
                    onClick={() => setPreviewGroup(group)}
                    aria-label={`Preview certificate for ${label}`}
                    aria-pressed={previewGroup === group}
                >
                    <Eye className="h-4 w-4" />
                </Button>
            </div>
        </div>
    )

    const previewsDefault = previewGroup === EVERYONE && !rules[EVERYONE]
    const previewTemplate = data && !previewsDefault && templateFor(previewGroup)

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
            <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Certificate</DialogTitle>
                    <DialogDescription>
                        Choose the certificate learners get after completing <strong>{course.name}</strong>.
                    </DialogDescription>
                </DialogHeader>

                {loadError ? (
                    <div className="flex flex-col items-center gap-3 py-10">
                        <p role="alert" className="text-center text-sm text-red-600">{loadError}</p>
                        <Button variant="outline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry</Button>
                    </div>
                ) : !data ? (
                    <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        Loading certificates...
                    </div>
                ) : (
                    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                        <div className="min-w-0 space-y-4">
                            {renderRow(groups[0])}
                            <p className="border-t pt-4 text-sm text-muted-foreground">
                                Different certificate for a learner type (optional)
                            </p>
                            {groups.slice(1).map(renderRow)}
                        </div>
                        <div className="min-w-0 space-y-2">
                            <p className="text-sm font-medium">
                                Preview: {groups.find(({ value }) => value === previewGroup).label}
                            </p>
                            {previewsDefault ? (
                                <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                                    Learners get the default certificate, which is set for all courses on the{' '}
                                    <Link href="/course-management/certificates" className="font-medium text-primary underline">
                                        Default Certificates
                                    </Link>{' '}
                                    page.
                                </p>
                            ) : previewTemplate ? (
                                <>
                                    <CertificatePreview
                                        key={previewTemplate.id}
                                        template={previewTemplate}
                                        course={{ name: course.name, type: data.courseType }}
                                    />
                                    <p className="text-xs text-muted-foreground">
                                        {previewTemplate.name}, shown with sample details.
                                    </p>
                                </>
                            ) : (
                                <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                                    No certificate is set, so learners will not see a certificate button.
                                </p>
                            )}
                        </div>
                    </div>
                )}

                <DialogFooter className="gap-2 sm:gap-0">
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
                    <Button onClick={save} disabled={saving || changes.length === 0}>
                        {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                        {saving ? 'Saving...' : 'Save'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
