import { useEffect, useState } from 'react'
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
import { EVERYONE, LEARNER_GROUPS, fallbackFor } from '@/lib/certificates/course-certificate'
import { loadCertificateDesigns, saveBulkCertificates } from '@/lib/certificates/course-certificate-api'
import { CertificatePreview } from './CourseCertificateDialog'

const KEEP = 'keep'
const USE_DEFAULT = 'default'
const GROUPS = [{ value: EVERYONE, label: 'Everyone' }, ...LEARNER_GROUPS]
// The selected courses can have different names, so the preview shows a sample one.
const SAMPLE_COURSE = { name: 'Sample Course', type: 'course' }

/** Sets the certificate of many courses at once. A row left on "Keep as is" changes nothing for that learner type. */
export function BulkCertificateDialog({ courseIds, open, onOpenChange, onSaved }) {
    const { toast } = useToast()
    const [data, setData] = useState(null)
    const [loadError, setLoadError] = useState('')
    const [loadAttempt, setLoadAttempt] = useState(0)
    const [choices, setChoices] = useState({})
    const [previewGroup, setPreviewGroup] = useState(EVERYONE)
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        if (!open) return undefined
        const controller = new AbortController()
        setData(null)
        setLoadError('')
        setChoices({})
        setPreviewGroup(EVERYONE)
        loadCertificateDesigns(controller.signal)
            .then((loaded) => { if (!controller.signal.aborted) setData(loaded) })
            .catch((error) => { if (!controller.signal.aborted) setLoadError(error.message) })
        return () => controller.abort()
    }, [open, loadAttempt])

    const count = courseIds.length
    const changes = GROUPS.filter(({ value }) => choices[value] && choices[value] !== KEEP)
        .map(({ value }) => ({ group: value, templateId: choices[value] === USE_DEFAULT ? null : choices[value] }))

    const templateById = new Map((data?.templates ?? []).map((template) => [template.id, template]))
    const nameOf = (templateId) => templateById.get(templateId)?.name ?? 'No certificate'

    /**
     * What "Use default" gives a learner type. If this window also sets Everyone, each course falls back to that design;
     * otherwise it falls back to the defaults, unless a course keeps an Everyone design of its own (exact is false then).
     */
    const defaultChoice = (group) => {
        const everyone = choices[EVERYONE] ?? KEEP
        if (group !== EVERYONE && everyone !== KEEP && everyone !== USE_DEFAULT) {
            return { templateId: everyone, label: `Same as Everyone: ${nameOf(everyone)}`, exact: true }
        }
        const { templateId } = fallbackFor(group, {}, data.defaultRules)
        return { templateId, label: `Use default: ${nameOf(templateId)}`, exact: group === EVERYONE || everyone === USE_DEFAULT }
    }

    const choose = (group, value) => {
        setChoices((current) => ({ ...current, [group]: value }))
        setPreviewGroup(group)
    }

    const save = async () => {
        setSaving(true)
        try {
            await saveBulkCertificates(courseIds, changes)
            toast({ title: 'Success!', description: `Certificate updated for ${count} course(s).` })
            onSaved()
            onOpenChange(false)
        } catch (error) {
            toast({ title: 'Error', description: error.message, variant: 'destructive' })
        } finally {
            setSaving(false)
        }
    }

    const renderRow = ({ value: group, label }) => (
        <div key={group} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
            <span className="text-sm font-medium sm:w-32 sm:shrink-0">{label}</span>
            <div className="flex min-w-0 flex-1 items-center gap-2">
                <Select value={choices[group] ?? KEEP} onValueChange={(value) => choose(group, value)} disabled={saving}>
                    <SelectTrigger aria-label={`Certificate for ${label}`} className="min-w-0 flex-1">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={KEEP}>Keep as is</SelectItem>
                        <SelectItem value={USE_DEFAULT}>{defaultChoice(group).label}</SelectItem>
                        {data.templates.filter((template) => template.status === 'published').map((template) => (
                            <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>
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

    const previewChoice = choices[previewGroup] ?? KEEP
    const previewDefault = data && previewChoice === USE_DEFAULT ? defaultChoice(previewGroup) : null
    const previewTemplate = templateById.get(previewDefault ? previewDefault.templateId : previewChoice)

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
            <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Set certificate</DialogTitle>
                    <DialogDescription>
                        Choose the certificate learners get after completing any of the <strong>{count} selected course(s)</strong>.
                        Rows left on &quot;Keep as is&quot; are not changed.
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
                            {renderRow(GROUPS[0])}
                            <p className="border-t pt-4 text-sm text-muted-foreground">
                                Different certificate for a learner type (optional)
                            </p>
                            {GROUPS.slice(1).map(renderRow)}
                        </div>
                        <div className="min-w-0 space-y-2">
                            <p className="text-sm font-medium">
                                Preview: {GROUPS.find(({ value }) => value === previewGroup).label}
                            </p>
                            {previewTemplate ? (
                                <>
                                    <CertificatePreview key={previewTemplate.id} template={previewTemplate} course={SAMPLE_COURSE} />
                                    <p className="text-xs text-muted-foreground">{previewTemplate.name}, shown with sample details.</p>
                                    {previewDefault && !previewDefault.exact && (
                                        <p className="text-xs text-muted-foreground">
                                            Courses that have their own Everyone certificate use that one instead.
                                        </p>
                                    )}
                                </>
                            ) : (
                                <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                                    {previewDefault
                                        ? 'No default certificate is set, so learners will not see a certificate button.'
                                        : 'Each course keeps the certificate it has now.'}
                                </p>
                            )}
                        </div>
                    </div>
                )}

                <DialogFooter className="gap-2 sm:gap-0">
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
                    <Button onClick={save} disabled={saving || changes.length === 0}>
                        {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                        {saving ? 'Saving...' : `Save for ${count} course(s)`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
