'use client'

import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { GraduationCap, Plus, Download, FileUp, ChevronDown, FileSpreadsheet, BookOpen, Award } from 'lucide-react'
import Link from 'next/link'

import { useState, useEffect, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'

// Import modular components
import { BulkActionBar } from './course-management/BulkActionBar'
import { CourseFilters } from './course-management/CourseFilters'
import { CourseList } from './course-management/CourseList'
import { CreateCourseModal } from './course-management/CreateCourseModal'
import { BulkResourceUpdateModal } from './course-management/BulkResourceUpdateModal'
import { BulkCourseUploadModal } from './course-management/BulkCourseUploadModal'
import { DeleteConfirmationDialog } from './course-management/DeleteConfirmationDialog'
import { CourseDetailsDialog } from './course-management/CourseDetailsDialog'
import { CourseCertificateDialog } from './course-management/CourseCertificateDialog'
import { BulkCertificateDialog } from './course-management/BulkCertificateDialog'

import { useDebounce } from '@/hooks/use-debounce'

export default function CourseManagementPage() {
    const { toast } = useToast()

    // Course list state
    const [courses, setCourses] = useState([])
    const courseRequestRef = useRef(0)
    const [categories, setCategories] = useState([])
    const [loadingCourses, setLoadingCourses] = useState(true)
    const [searchQuery, setSearchQuery] = useState('')
    const debouncedSearchQuery = useDebounce(searchQuery, 500)
    const [filterUniversity, setFilterUniversity] = useState('all')
    const [filterCategory, setFilterCategory] = useState('all')
    const [filterStatus, setFilterStatus] = useState('all')
    const [sortBy, setSortBy] = useState('date-newest')
    const [page, setPage] = useState(1)
    const [totalCourses, setTotalCourses] = useState(0)
    const [hasMore, setHasMore] = useState(false)
    const [viewMode, setViewMode] = useState('grid')

    // Persist view mode
    useEffect(() => {
        const savedMode = localStorage.getItem('courseViewMode')
        if (savedMode) setViewMode(savedMode)
    }, [])

    useEffect(() => {
        localStorage.setItem('courseViewMode', viewMode)
    }, [viewMode])

    // Phase 2: Bulk operations
    const [selectedCourses, setSelectedCourses] = useState(new Set())
    const [bulkDeleting, setBulkDeleting] = useState(false)
    const [selectingAll, setSelectingAll] = useState(false)

    // Universities state
    const [universities, setUniversities] = useState([])
    const [loadingUniversities, setLoadingUniversities] = useState(true)

    // Edit/Delete/View state
    const [editingCourse, setEditingCourse] = useState(null)
    const [deletingCourse, setDeletingCourse] = useState(null)
    const [certificateCourse, setCertificateCourse] = useState(null)
    const [showBulkCertificate, setShowBulkCertificate] = useState(false)
    const [viewingCourse, setViewingCourse] = useState(null)
    const [detailsOpen, setDetailsOpen] = useState(false)

    // Create course modal state
    const [showCreateModal, setShowCreateModal] = useState(false)

    // Bulk resource update modal state
    const [showBulkResourcesModal, setShowBulkResourcesModal] = useState(false)
    const [bulkModalStep, setBulkModalStep] = useState(1)

    // Bulk course upload modal state
    const [showBulkCourseModal, setShowBulkCourseModal] = useState(false)

    const openBulkModal = (step = 1) => {
        setBulkModalStep(step)
        setShowBulkResourcesModal(true)
    }

    // === Helper Functions ===

    // Export to CSV
    const handleExportCSV = () => {
        try {
            // Create CSV header
            const headers = ['Course Name', 'Course Code', 'University', 'Category', 'Status', 'Duration', 'Credits', 'Created Date', 'Description']

            // Helper to escape CSV fields + neutralize formula injection.
            // Spreadsheet apps evaluate cells starting with = + - @ (plus
            // leading whitespace/control chars) as formulas; prefix with a
            // single quote so user-controlled values stay inert text.
            const escapeCsv = (field) => {
                if (field === null || field === undefined) return ''
                let stringField = String(field).replace(/^[\s\u0000-\u0020]+/, '')
                if (/^[=+\-@]/.test(stringField)) stringField = `'${stringField}`
                return `"${stringField.replace(/"/g, '""')}"`
            }

            // Create CSV rows
            const rows = courses.map(course => [
                course.name,
                course.course_code,
                course.university,
                course.category,
                course.approval_status,
                course.duration,
                course.credits,
                course.created_at ? new Date(course.created_at).toLocaleDateString() : '',
                course.description
            ])

            // Combine header and rows
            const csvContent = [
                headers.map(h => `"${h}"`).join(','),
                ...rows.map(row => row.map(escapeCsv).join(','))
            ].join('\n')

            // Create blob and download
            const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
            const link = document.createElement('a')
            link.href = URL.createObjectURL(blob)
            link.download = `courses_export_${new Date().toISOString().split('T')[0]}.csv`
            link.click()

            toast({
                title: 'Success!',
                description: `Exported ${courses.length} courses to CSV`,
            })
        } catch (error) {
            console.error('Export error:', error)
            toast({
                title: 'Error',
                description: 'Failed to export courses',
                variant: 'destructive'
            })
        }
    }

    // Bulk selection
    const handleSelectCourse = (courseId) => {
        setSelectedCourses(prev => {
            const newSet = new Set(prev)
            if (newSet.has(courseId)) {
                newSet.delete(courseId)
            } else {
                newSet.add(courseId)
            }
            return newSet
        })
    }

    // Select all courses across every page of the current filtered result
    const handleSelectAll = async () => {
        setSelectingAll(true)

        try {
            const params = new URLSearchParams({
            all: 'true',
            limit: '1000',
            sort: sortBy,
            t: Date.now().toString()
        })

        if (debouncedSearchQuery) params.append('search', debouncedSearchQuery)
        if (filterUniversity !== 'all') params.append('university', filterUniversity)
        if (filterCategory !== 'all') params.append('category', filterCategory)
        if (filterStatus !== 'all') params.append(['Active', 'Upcoming', 'Draft', 'Archived'].includes(filterStatus) ? 'status' : 'approval_status', filterStatus)

            const response = await fetch(`/api/courses?${params.toString()}`, { cache: 'no-store' })
            const data = await response.json()

            if (!response.ok) {
                throw new Error(data.error || 'Failed to load all courses for selection')
            }
            if (!Array.isArray(data.data)) {
                throw new Error(data.error || 'Failed to load all courses for selection')
            }

            setSelectedCourses(new Set(data.data.map(course => course.id)))
            toast({
                title: 'Selection complete',
                description: `Selected ${data.data.length} course(s) across all pages.`
            })
        } catch (error) {
            toast({
                title: 'Selection failed',
                description: error.message || 'Failed to select all courses',
                variant: 'destructive'
            })
        } finally {
            setSelectingAll(false)
        }
    }

    // Bulk delete
    const handleBulkDelete = async () => {
        if (selectedCourses.size === 0) return

        try {
            setBulkDeleting(true)
            const deletePromises = Array.from(selectedCourses).map(courseId =>
                fetch(`/api/courses/${courseId}`, { method: 'DELETE' })
                    .then(response => ({ courseId, ok: response.ok, response }))
            )

            const results = await Promise.all(deletePromises)
            const successful = results.filter(r => r.ok).length
            const failed = results.filter(r => !r.ok).length

            if (successful > 0) {
                toast({
                    title: 'Success!',
                    description: failed > 0
                        ? `Deleted ${successful} course(s). ${failed} failed.`
                        : `Deleted ${successful} course(s) successfully`,
                })
            } else {
                toast({
                    title: 'Error',
                    description: 'Failed to delete courses',
                    variant: 'destructive'
                })
            }

            setSelectedCourses(new Set())
            await fetchCourses(1, false)
        } catch (error) {
            console.error('Bulk delete error:', error)
            toast({
                title: 'Error',
                description: 'Failed to delete some courses',
                variant: 'destructive'
            })
        } finally {
            setBulkDeleting(false)
        }
    }

    // Use the actual course catalog values for both dropdowns.
    const fetchCourseFilterOptions = async () => {
            try {
                const response = await fetch('/api/courses?filter_options=true', { cache: 'no-store' })
                const data = await response.json()

                if (response.ok && data.data) {
                    setUniversities(data.data.universities.map(name => ({ id: name, name })))
                    setCategories(data.data.categories)
                } else {
                    console.error('Failed to fetch universities:', data.error)
                }
            } catch (error) {
                console.error('Error fetching universities:', error)
            } finally {
                setLoadingUniversities(false)
            }
    }

    useEffect(() => {
        fetchCourseFilterOptions()
    }, [])

    // Fetch courses
    const fetchCourses = async (pageNum = 1, append = false) => {
        const requestId = ++courseRequestRef.current
        try {
            setLoadingCourses(true)

            if (!append) {
                setCourses([])
            }

            const params = new URLSearchParams({
                page: pageNum.toString(),
                limit: '20',
                sort: sortBy,
                t: Date.now().toString() // Prevent caching
            })

            if (debouncedSearchQuery) params.append('search', debouncedSearchQuery)
            if (filterUniversity !== 'all') params.append('university', filterUniversity)
            if (filterCategory !== 'all') params.append('category', filterCategory)
            if (filterStatus !== 'all') params.append(['Active', 'Upcoming', 'Draft', 'Archived'].includes(filterStatus) ? 'status' : 'approval_status', filterStatus)

            const response = await fetch(`/api/courses?${params.toString()}`, {
                cache: 'no-store',
                headers: {
                    'Pragma': 'no-cache',
                    'Cache-Control': 'no-cache'
                }
            })
            const data = await response.json()

            if (requestId !== courseRequestRef.current) return

            if (response.ok && data.data) {
                if (append) {
                    setCourses(prev => {
                        const existingIds = new Set(prev.map(c => c.id))
                        const uniqueNewCourses = data.data.filter(c => !existingIds.has(c.id))
                        return [...prev, ...uniqueNewCourses]
                    })
                } else {
                    setCourses(data.data)
                }
                setTotalCourses(data.pagination?.total || 0)
                setHasMore(data.pagination?.page < data.pagination?.totalPages)
                setPage(pageNum)
            } else {
                console.error('Failed to fetch courses:', data.error)
                toast({
                    title: 'Error',
                    description: 'Failed to load courses',
                    variant: 'destructive'
                })
            }
        } catch (error) {
            if (requestId !== courseRequestRef.current) return
            console.error('Error fetching courses:', error)
            toast({
                title: 'Error',
                description: 'Failed to load courses',
                variant: 'destructive'
            })
        } finally {
            if (requestId === courseRequestRef.current) setLoadingCourses(false)
        }
    }

    // Fetch courses on mount and filter/sort changes
    useEffect(() => {
        fetchCourses(1, false)
        setSelectedCourses(new Set()) // Clear selection on filter change
    }, [debouncedSearchQuery, filterUniversity, filterCategory, filterStatus, sortBy])

    const loadMore = () => {
        if (hasMore && !loadingCourses) {
            fetchCourses(page + 1, true)
        }
    }

    const handleEdit = (course) => {
        setEditingCourse(course)
        setShowCreateModal(true)
    }

    const handleDelete = async () => {
        if (!deletingCourse) return

        try {
            const response = await fetch(`/api/courses/${deletingCourse.id}`, {
                method: 'DELETE'
            })

            const data = await response.json()

            if (response.ok && data.success) {
                toast({
                    title: 'Success!',
                    description: data.message || 'Course deleted successfully',
                })
                setDeletingCourse(null)
                fetchCourses(1, false)
            } else {
                throw new Error(data.error || 'Failed to delete course')
            }
        } catch (error) {
            console.error('Delete error:', error)
            toast({
                title: 'Error',
                description: error.message || 'Failed to delete course. Please try again.',
                variant: 'destructive'
            })
        }
    }

    const handleViewDetails = (course) => {
        setViewingCourse(course)
        setDetailsOpen(true)
    }

    const handleCourseSuccess = () => {
        toast({
            title: 'Success!',
            description: editingCourse ? 'Course updated successfully.' : 'Course created successfully.',
        })
        setEditingCourse(null)
        fetchCourses(1, false)
        fetchCourseFilterOptions()
    }

    const getStatusBadge = (status) => {
        const statusMap = {
            'Draft': 'secondary',
            'pending': 'secondary',
            'Active': 'default',
            'approved': 'default',
            'rejected': 'destructive'
        }
        return (
            <Badge variant={statusMap[status] || 'secondary'}>
                {status}
            </Badge>
        )
    }

    const isSearching = searchQuery !== debouncedSearchQuery || (loadingCourses && courses.length > 0)

    return (
        <div className="space-y-6">
            {/* Bulk Action Bar */}
            <BulkActionBar
                selectedCount={selectedCourses.size}
                onClearSelection={() => setSelectedCourses(new Set())}
                onDelete={handleBulkDelete}
                isDeleting={bulkDeleting}
                isSelecting={selectingAll}
                totalCourses={totalCourses}
                onSelectAll={handleSelectAll}
                onSetCertificate={() => setShowBulkCertificate(true)}
            />

            {/* Page Header */}
            <div className={`flex items-center justify-between pb-4 border-b border-white/20 dark:border-slate-700/50 ${selectedCourses.size > 0 ? 'mt-16' : ''}`}>
                <div className="flex items-center gap-4">
                    <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-purple-600 rounded-2xl flex items-center justify-center shadow-lg shadow-blue-500/25">
                        <GraduationCap className="h-6 w-6 text-white" />
                    </div>
                    <div>
                        <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
                            Course Management
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            Manage courses and course catalog ({totalCourses} total)
                        </p>
                    </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" asChild>
                        <Link href="/course-management/certificates">
                            <Award className="h-4 w-4 mr-2" />
                            Default Certificates
                        </Link>
                    </Button>
                    <Button
                        variant="outline"
                        onClick={handleExportCSV}
                        disabled={courses.length === 0}
                    >
                        <Download className="h-4 w-4 mr-2" />
                        Export CSV
                    </Button>

                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="outline"
                                className="gap-2"
                                title="Bulk resource actions"
                            >
                                <FileUp className="h-4 w-4" />
                                Bulk Resources
                                <ChevronDown className="h-4 w-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-72 p-2">
                            <DropdownMenuItem
                                onClick={() => openBulkModal(1)}
                                disabled={selectedCourses.size === 0}
                                className="flex flex-col items-start gap-1 rounded-lg px-4 py-3"
                            >
                                <span className="flex items-center gap-2 font-medium">
                                    <FileSpreadsheet className="h-4 w-4" />
                                    Bulk Resources
                                </span>
                                <span className="text-xs text-muted-foreground">
                                    {selectedCourses.size > 0
                                        ? `Add resources to ${selectedCourses.size} selected course(s)`
                                        : 'Select courses first'}
                                </span>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => openBulkModal(3)}
                                className="flex flex-col items-start gap-1 rounded-lg px-4 py-3"
                            >
                                <span className="flex items-center gap-2 font-medium">
                                    <FileUp className="h-4 w-4" />
                                    Import Template
                                </span>
                                <span className="text-xs text-muted-foreground">
                                    Import a filled workbook using its embedded IDs
                                </span>
                            </DropdownMenuItem>
                            <div className="h-px bg-gray-200 dark:bg-gray-700 my-1" />
                            <DropdownMenuItem
                                onClick={() => setShowBulkCourseModal(true)}
                                className="flex flex-col items-start gap-1 rounded-lg px-4 py-3"
                            >
                                <span className="flex items-center gap-2 font-medium">
                                    <BookOpen className="h-4 w-4" />
                                    Import New Courses
                                </span>
                                <span className="text-xs text-muted-foreground">
                                    Create brand new courses with modules and lessons
                                </span>
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>

                    <Button
                        onClick={() => {
                            setEditingCourse(null)
                            setShowCreateModal(true)
                        }}
                        className="bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700 text-white"
                    >
                        <Plus className="h-4 w-4 mr-2" />
                        Create Course
                    </Button>
                </div>
            </div>

            {/* Filters */}
            <CourseFilters
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                filterUniversity={filterUniversity}
                setFilterUniversity={setFilterUniversity}
                filterCategory={filterCategory}
                setFilterCategory={setFilterCategory}
                filterStatus={filterStatus}
                setFilterStatus={setFilterStatus}
                sortBy={sortBy}
                setSortBy={setSortBy}
                universities={universities}
                categories={categories}
                loadingUniversities={loadingUniversities}
                viewMode={viewMode}
                setViewMode={setViewMode}
                isSearching={isSearching}
            />

            {/* Course List */}
            <CourseList
                courses={courses}
                loadingCourses={loadingCourses}
                selectedCourses={selectedCourses}
                onSelectCourse={handleSelectCourse}
                onEdit={handleEdit}
                onCertificate={setCertificateCourse}
                onDelete={(course) => setDeletingCourse(course)}
                onViewDetails={handleViewDetails}
                hasMore={hasMore}
                loadMore={loadMore}
                getStatusBadge={getStatusBadge}
                viewMode={viewMode}
            />

            {/* Create/Edit Course Modal */}
            <CreateCourseModal
                open={showCreateModal}
                onOpenChange={(open) => {
                    setShowCreateModal(open)
                    if (!open) setEditingCourse(null)
                }}
                editingCourse={editingCourse}
                onSuccess={handleCourseSuccess}
                universities={universities}
            />

            <DeleteConfirmationDialog
                course={deletingCourse}
                open={!!deletingCourse}
                onOpenChange={() => setDeletingCourse(null)}
                onConfirm={handleDelete}
            />

            <CourseCertificateDialog
                course={certificateCourse}
                open={!!certificateCourse}
                onOpenChange={() => setCertificateCourse(null)}
            />

            <BulkCertificateDialog
                courseIds={Array.from(selectedCourses)}
                open={showBulkCertificate}
                onOpenChange={setShowBulkCertificate}
                onSaved={() => setSelectedCourses(new Set())}
            />

            <BulkResourceUpdateModal
                open={showBulkResourcesModal}
                onOpenChange={setShowBulkResourcesModal}
                initialStep={bulkModalStep}
                selectedCourses={Array.from(selectedCourses).map(id => ({ id }))}
                onSuccess={() => {
                    setSelectedCourses(new Set())
                    fetchCourses(1, false)
                }}
            />

            <BulkCourseUploadModal
                open={showBulkCourseModal}
                onOpenChange={setShowBulkCourseModal}
                onSuccess={() => {
                    fetchCourses(1, false)
                }}
            />

            <CourseDetailsDialog
                course={viewingCourse}
                open={detailsOpen}
                onOpenChange={(open) => {
                    setDetailsOpen(open)
                    if (!open) {
                        // Delay clearing the course to allow close animation
                        setTimeout(() => setViewingCourse(null), 200)
                        // Ensure pointer-events are restored
                        document.body.style.pointerEvents = ''
                    }
                }}
            />
        </div>
    )
}
