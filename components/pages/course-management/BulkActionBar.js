import { Button } from '@/components/ui/button'
import { Award, Loader2, Trash2, X } from 'lucide-react'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from '@/components/ui/alert-dialog'

export function BulkActionBar({ selectedCount, onClearSelection, onDelete, isDeleting, isSelecting, totalCourses, onSelectAll, onSetCertificate }) {
    if (selectedCount === 0) return null

    return (
        <div className="fixed bottom-0 left-0 right-0 z-50 bg-blue-600 text-white py-3 px-6 shadow-lg animate-in slide-in-from-bottom duration-300">
            <div className="max-w-7xl mx-auto flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                    <span className="font-semibold">{selectedCount} course(s) selected</span>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={onClearSelection}
                        className="text-white hover:bg-blue-700"
                    >
                        <X className="h-4 w-4 mr-2" />
                        Clear Selection
                    </Button>
                    {totalCourses > selectedCount && (
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={onSelectAll}
                            disabled={isSelecting}
                            className="text-white hover:bg-blue-700 disabled:opacity-70"
                        >
                            {isSelecting ? (
                                <>
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                    Selecting all...
                                </>
                            ) : (
                                `Select All (${totalCourses})`
                            )}
                        </Button>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {/* Wait for Select All, so the dialog never opens on a selection that is still changing. */}
                    <Button variant="secondary" onClick={onSetCertificate} disabled={isDeleting || isSelecting}>
                        <Award className="h-4 w-4 mr-2" />
                        Set Certificate
                    </Button>
                    <AlertDialog>
                        <AlertDialogTrigger asChild>
                            <Button
                                variant="destructive"
                                disabled={isDeleting}
                            >
                                {isDeleting ? (
                                    <>
                                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                        Deleting...
                                    </>
                                ) : (
                                    <>
                                        <Trash2 className="h-4 w-4 mr-2" />
                                        Delete Selected
                                    </>
                                )}
                            </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                            <AlertDialogHeader>
                                <AlertDialogTitle>Delete {selectedCount} course(s)?</AlertDialogTitle>
                                <AlertDialogDescription>
                                    This action cannot be undone. This will permanently delete the selected courses.
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction
                                    onClick={onDelete}
                                    className="bg-red-600 hover:bg-red-700"
                                >
                                    Delete {selectedCount} Course(s)
                                </AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                </div>
            </div>
        </div>
    )
}