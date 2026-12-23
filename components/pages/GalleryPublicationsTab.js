'use client'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { TableLoader } from '@/components/ui/page-loader'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import {
  Award,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  FolderGit2,
  Image as ImageIcon,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  User,
  Video,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

function resolveGalleryAssetSrc(url) {
  if (!url || typeof url !== 'string') return null
  
  try {
    const parsed = new URL(url, window.location.origin)
    
    // Only allow http: and https: protocols
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null
    }
    
    // If it's one of our internal storage domains, proxy through the asset endpoint
    if (parsed.hostname === 'storage-sp.rareminds.in' || 
        parsed.hostname.endsWith('.r2.dev') ||
        parsed.hostname === window.location.hostname) {
      return `/api/gallery-publications/asset?url=${encodeURIComponent(url)}`
    }
    
    // For external URLs (e.g., demo videos, educational resources), allow direct access
    return url
  } catch {
    // If URL parsing fails, reject it
    return null
  }
}

function resolveDocumentUrl(url) {
  if (!url || typeof url !== 'string') return null
  
  try {
    const parsed = new URL(url, window.location.origin)
    
    // Only allow http: and https: protocols for security
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null
    }
    
    // Check if this is a valid gallery key (uploads/<uuid>/gallery/...)
    const pathname = parsed.pathname;
    const galleryKeyPattern = /^\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/gallery\/(projects|certificates)\//i;
    
    // If it's a gallery key, proxy through asset endpoint for consistent handling
    if (galleryKeyPattern.test(pathname)) {
      return `/api/gallery-publications/asset?url=${encodeURIComponent(url)}`
    }
    
    // For non-gallery URLs (external credentials or internal storage), allow direct access
    // This includes Coursera, Udacity, and other external credential URLs
    // as well as internal storage URLs outside the gallery path
    return url
  } catch {
    // If URL parsing fails, don't render the link
    return null
  }
}


function formatDate(dateStr) {
  if (!dateStr) return null
  try {
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return dateStr
  }
}

export default function GalleryPublicationsTab({ currentUser }) {
  const { toast } = useToast()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState({
    totalPending: 0,
    totalApproved: 0,
    totalWithdrawn: 0,
  })
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  })
  const [filters, setFilters] = useState({
    search: '',
    status: 'pending',
    type: 'all',
    sortOrder: 'desc',
  })

  const [selectedItem, setSelectedItem] = useState(null)
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectionReason, setRejectionReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [previewMedia, setPreviewMedia] = useState(null)

  const searchDebounceRef = useRef(null)
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const abortControllerRef = useRef(null)

  const fetchItems = useCallback(async () => {
    // Cancel any previous in-flight request to prevent stale responses
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }

    // Create new controller for this fetch
    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      setLoading(true)
      const params = new URLSearchParams({
        page: pagination.page.toString(),
        limit: pagination.limit.toString(),
        status: filters.status,
        type: filters.type,
        sortOrder: filters.sortOrder,
      })
      if (debouncedSearch) params.append('search', debouncedSearch)

      const response = await fetch(`/api/gallery-publications?${params}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      const data = await response.json()

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to fetch gallery publications')
      }

      // Only update state if this request wasn't aborted
      if (!controller.signal.aborted) {
        setItems(data.items || [])
        if (data.stats) setStats(data.stats)
        if (data.pagination) {
          setPagination((prev) => ({
            ...prev,
            total: data.pagination.total || 0,
            totalPages: data.pagination.totalPages || 0,
          }))
        }
      }
    } catch (error) {
      // Don't show error toast if request was aborted
      if (error.name === 'AbortError') {
        return
      }
      toast({
        title: 'Error',
        description: error.message || 'Failed to fetch gallery publications',
        variant: 'destructive',
      })
    } finally {
      // Only clear loading if this request wasn't aborted
      if (!controller.signal.aborted) {
        setLoading(false)
      }
    }
  }, [pagination.page, pagination.limit, filters.status, filters.type, filters.sortOrder, debouncedSearch, toast])

  useEffect(() => {
    fetchItems()
  }, [fetchItems])

  useEffect(() => {
    const handleRefresh = () => {
      fetchItems()
    }
    window.addEventListener('refreshPage', handleRefresh)
    return () => {
      window.removeEventListener('refreshPage', handleRefresh)
      // Cancel any pending request on unmount
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
    }
  }, [fetchItems])

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current)
      }
    }
  }, [])

  const handleSearchChange = (e) => {
    const value = e.target.value
    setFilters((prev) => ({ ...prev, search: value }))
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    searchDebounceRef.current = setTimeout(() => {
      setDebouncedSearch(value.trim())
      setPagination((prev) => ({ ...prev, page: 1 }))
    }, 300)
  }

  const handleApprove = async () => {
    if (!selectedItem) return
    try {
      setSubmitting(true)
      const response = await fetch('/api/gallery-publications/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedItem.id,
          adminId: currentUser?.id,
          notes: 'Approved for gallery',
        }),
      })
      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Approval failed')
      }

      toast({
        title: 'Approved',
        description: data.message || 'Approved successfully',
      })
      setApproveConfirmOpen(false)
      setSelectedItem(null)
      
      // After action, refetch and check if current page is now empty
      // If page > 1 and no items, step back to page 1
      setLoading(true)
      const params = new URLSearchParams({
        page: pagination.page.toString(),
        limit: pagination.limit.toString(),
        status: filters.status,
        type: filters.type,
        sortOrder: filters.sortOrder,
      })
      if (debouncedSearch) params.append('search', debouncedSearch)
      
      const refetchResponse = await fetch(`/api/gallery-publications?${params}`, {
        cache: 'no-store',
      })
      const refetchData = await refetchResponse.json()
      setLoading(false)
      
      if (refetchData.success) {
        setItems(refetchData.items || [])
        if (refetchData.stats) setStats(refetchData.stats)
        if (refetchData.pagination) {
          const newPagination = {
            ...pagination,
            total: refetchData.pagination.total || 0,
            totalPages: refetchData.pagination.totalPages || 0,
          }
          // If current page is empty but total > 0 and we're on page > 1, step back
          if (refetchData.items?.length === 0 && newPagination.total > 0 && pagination.page > 1) {
            newPagination.page = Math.max(1, pagination.page - 1)
          }
          setPagination(newPagination)
        }
      }
    } catch (error) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to approve item',
        variant: 'destructive',
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleReject = async () => {
    if (!selectedItem) return
    const trimmed = rejectionReason.trim()
    if (trimmed.length < 10) {
      toast({
        title: 'Validation Error',
        description: 'Rejection reason must be at least 10 characters.',
        variant: 'destructive',
      })
      return
    }

    try {
      setSubmitting(true)
      const response = await fetch('/api/gallery-publications/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedItem.id,
          adminId: currentUser?.id,
          reason: trimmed,
        }),
      })
      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Rejection failed')
      }

      toast({
        title: 'Rejected',
        description: data.message || 'Item rejected.',
      })
      setRejectOpen(false)
      setRejectionReason('')
      setSelectedItem(null)
      
      // After action, refetch and check if current page is now empty
      // If page > 1 and no items, step back to page 1
      setLoading(true)
      const params = new URLSearchParams({
        page: pagination.page.toString(),
        limit: pagination.limit.toString(),
        status: filters.status,
        type: filters.type,
        sortOrder: filters.sortOrder,
      })
      if (debouncedSearch) params.append('search', debouncedSearch)
      
      const refetchResponse = await fetch(`/api/gallery-publications?${params}`, {
        cache: 'no-store',
      })
      const refetchData = await refetchResponse.json()
      setLoading(false)
      
      if (refetchData.success) {
        setItems(refetchData.items || [])
        if (refetchData.stats) setStats(refetchData.stats)
        if (refetchData.pagination) {
          const newPagination = {
            ...pagination,
            total: refetchData.pagination.total || 0,
            totalPages: refetchData.pagination.totalPages || 0,
          }
          // If current page is empty but total > 0 and we're on page > 1, step back
          if (refetchData.items?.length === 0 && newPagination.total > 0 && pagination.page > 1) {
            newPagination.page = Math.max(1, pagination.page - 1)
          }
          setPagination(newPagination)
        }
      }
    } catch (error) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to reject item',
        variant: 'destructive',
      })
    } finally {
      setSubmitting(false)
    }
  }

  const getStatusBadgeClass = (status) => {
    if (status === 'approved') return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
    if (status === 'withdrawn') return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
    return 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400'
  }

  return (
    <div className="space-y-6">
      {/* Stat Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="neu-card">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Pending Review</p>
                <p className="text-2xl font-bold text-yellow-600">{stats.totalPending}</p>
              </div>
              <RefreshCw className="h-8 w-8 text-yellow-500" />
            </div>
          </CardContent>
        </Card>
        <Card className="neu-card">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Approved</p>
                <p className="text-2xl font-bold text-green-600">{stats.totalApproved}</p>
              </div>
              <CheckCircle2 className="h-8 w-8 text-green-500" />
            </div>
          </CardContent>
        </Card>
        <Card className="neu-card">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Rejected</p>
                <p className="text-2xl font-bold text-red-600">{stats.totalWithdrawn}</p>
              </div>
              <XCircle className="h-8 w-8 text-red-500" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters & List */}
      <Card className="neu-card">
        <CardHeader>
          <div className="space-y-4">
            <div className="flex flex-col md:flex-row gap-4">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by title, learner name, email, or institution..."
                  value={filters.search}
                  onChange={handleSearchChange}
                  className="pl-10"
                />
              </div>

              <Select
                value={filters.status}
                onValueChange={(value) => {
                  setFilters((prev) => ({ ...prev, status: value }))
                  setPagination((prev) => ({ ...prev, page: 1 }))
                }}
              >
                <SelectTrigger className="w-[160px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="withdrawn">Rejected</SelectItem>
                  <SelectItem value="all">All Status</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={filters.type}
                onValueChange={(value) => {
                  setFilters((prev) => ({ ...prev, type: value }))
                  setPagination((prev) => ({ ...prev, page: 1 }))
                }}
              >
                <SelectTrigger className="w-[160px]">
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="project">Projects</SelectItem>
                  <SelectItem value="certificate">Certificates</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={filters.sortOrder}
                onValueChange={(value) => {
                  setFilters((prev) => ({ ...prev, sortOrder: value }))
                  setPagination((prev) => ({ ...prev, page: 1 }))
                }}
              >
                <SelectTrigger className="w-[160px]">
                  <SelectValue placeholder="Sort by" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="desc">Newest First</SelectItem>
                  <SelectItem value="asc">Oldest First</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="text-sm text-muted-foreground">
              {!loading && `Showing ${items.length} of ${pagination.total} submissions`}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {loading ? (
            <TableLoader rows={5} />
          ) : items.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">
              No gallery publication requests found
            </p>
          ) : (
            <div className="space-y-3">
              {items.map((item) => {
                const coverSrc = resolveGalleryAssetSrc(item.galleryCoverImage)
                return (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-gray-50 hover:bg-gray-100 rounded-lg transition-colors dark:bg-gray-800/50 dark:hover:bg-gray-800"
                  >
                    <div className="flex items-start sm:items-center gap-4 min-w-0">
                      <div className="w-16 h-16 rounded-lg overflow-hidden border bg-muted flex items-center justify-center flex-shrink-0">
                        {coverSrc ? (
                          <img
                            src={coverSrc}
                            alt={item.title}
                            className="w-full h-full object-cover"
                          />
                        ) : item.contentType === 'project' ? (
                          <FolderGit2 className="h-6 w-6 text-muted-foreground" />
                        ) : (
                          <Award className="h-6 w-6 text-muted-foreground" />
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium truncate dark:text-white">{item.title}</p>
                          <Badge variant="outline" className="capitalize">
                            {item.contentType}
                          </Badge>
                          <Badge className={getStatusBadgeClass(item.galleryStatus)}>
                            {item.galleryStatus === 'withdrawn'
                              ? 'Rejected'
                              : item.galleryStatus.charAt(0).toUpperCase() + item.galleryStatus.slice(1)}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{item.learner?.name || item.learner?.email || 'Learner'}</span>
                          {item.institution?.name && (
                            <span className="flex items-center gap-1">
                              <Building2 className="h-3 w-3" />
                              {item.institution.name}
                            </span>
                          )}
                          <span className="flex items-center gap-1">
                            <ImageIcon className="h-3 w-3" />
                            {item.galleryImages?.length || 0} screenshots
                          </span>
                          {item.galleryVideoUrl && (
                            <span className="flex items-center gap-1">
                              <Video className="h-3 w-3" />
                              Video
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSelectedItem(item)
                          setRejectionReason('')
                        }}
                      >
                        <Eye className="h-4 w-4 mr-2" />
                        View Details
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Pagination */}
          {!loading && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between mt-6 pt-4 border-t">
              <span className="text-sm text-muted-foreground">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPagination((prev) => ({ ...prev, page: prev.page - 1 }))}
                  disabled={pagination.page <= 1}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPagination((prev) => ({ ...prev, page: prev.page + 1 }))}
                  disabled={pagination.page >= pagination.totalPages}
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* View Details Modal */}
      <Dialog
        open={!!selectedItem}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedItem(null)
            setPreviewMedia(null)
          }
        }}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          {selectedItem && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2 pr-8">
                  <DialogTitle>{selectedItem.title}</DialogTitle>
                  <Badge variant="outline" className="capitalize">
                    {selectedItem.contentType}
                  </Badge>
                  <Badge className={getStatusBadgeClass(selectedItem.galleryStatus)}>
                    {selectedItem.galleryStatus === 'withdrawn'
                      ? 'Rejected'
                      : selectedItem.galleryStatus}
                  </Badge>
                </div>
                <DialogDescription>
                  Submitted {formatDate(selectedItem.createdAt) || 'recently'}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-5 py-2">
                {/* Learner & Institution Verification Info */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-lg bg-muted/50 border">
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Learner</p>
                    {selectedItem.learner?.name && (
                      <p className="text-sm font-medium flex items-center gap-1.5">
                        <User className="h-3.5 w-3.5 text-muted-foreground" />
                        {selectedItem.learner.name}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5" />
                      {selectedItem.learner?.email || 'No email'}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Institution & Verification</p>
                    {selectedItem.institution?.name ? (
                      <>
                        <p className="text-sm font-medium flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                          {selectedItem.institution.name}
                        </p>
                        {selectedItem.institutionVerification?.approvedAt && (
                          <p className="text-xs text-green-600 flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5" />
                            Verified by institution admin on {formatDate(selectedItem.institutionVerification.approvedAt)}
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Direct learner — no institution verification
                      </p>
                    )}
                  </div>
                </div>

                {/* Content Details */}
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold">
                    {selectedItem.contentType === 'project' ? 'Project Details' : 'Certificate Details'}
                  </h4>
                  {selectedItem.contentType === 'project' ? (
                    <div className="space-y-2 text-sm">
                      {selectedItem.contentDetails?.description && (
                        <p className="text-muted-foreground">{selectedItem.contentDetails.description}</p>
                      )}
                      {selectedItem.contentDetails?.techStack?.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedItem.contentDetails.techStack.map((tech, idx) => (
                            <Badge key={idx} variant="secondary">
                              {tech}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1 text-sm">
                      {selectedItem.contentDetails?.issuer && (
                        <p>
                          <span className="text-muted-foreground">Issuer: </span>
                          {selectedItem.contentDetails.issuer}
                        </p>
                      )}
                      {selectedItem.contentDetails?.documentUrl && resolveDocumentUrl(selectedItem.contentDetails.documentUrl) && (
                        <a
                          href={resolveDocumentUrl(selectedItem.contentDetails.documentUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 hover:underline text-xs"
                        >
                          View Credential / Document
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>

                {/* Gallery Description */}
                {selectedItem.galleryDescription && (
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold">Gallery Description</h4>
                    <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                      {selectedItem.galleryDescription}
                    </p>
                  </div>
                )}

                {/* Gallery Cover Image */}
                {selectedItem.galleryCoverImage && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold">Cover Image</h4>
                    <img
                      src={resolveGalleryAssetSrc(selectedItem.galleryCoverImage)}
                      alt="Gallery cover"
                      onClick={() =>
                        setPreviewMedia({
                          type: 'image',
                          url: resolveGalleryAssetSrc(selectedItem.galleryCoverImage),
                          title: 'Cover Image',
                        })
                      }
                      className="w-full max-h-64 object-cover rounded-lg border cursor-pointer hover:opacity-95"
                    />
                  </div>
                )}

                {/* Gallery Screenshots */}
                {selectedItem.galleryImages?.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold">
                      Screenshots ({selectedItem.galleryImages.length})
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {selectedItem.galleryImages.map((url, idx) => {
                        const src = resolveGalleryAssetSrc(url)
                        return (
                          <img
                            key={idx}
                            src={src}
                            alt={`Screenshot ${idx + 1}`}
                            onClick={() =>
                              setPreviewMedia({
                                type: 'image',
                                url: src,
                                title: `Screenshot ${idx + 1}`,
                              })
                            }
                            className="w-full h-28 object-cover rounded-lg border cursor-pointer hover:opacity-90"
                          />
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Demo Video */}
                {selectedItem.galleryVideoUrl && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold">Demo Video</h4>
                    <video
                      src={resolveGalleryAssetSrc(selectedItem.galleryVideoUrl)}
                      controls
                      className="w-full max-h-72 rounded-lg border bg-black"
                    />
                  </div>
                )}

                {/* Rejection Reason (if already withdrawn) */}
                {selectedItem.galleryStatus === 'withdrawn' && selectedItem.galleryRejectionReason && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                    <strong>Rejection reason:</strong> {selectedItem.galleryRejectionReason}
                  </div>
                )}
              </div>

              {selectedItem.galleryStatus === 'pending' && (
                <DialogFooter className="gap-2">
                  <Button
                    variant="outline"
                    className="text-red-600 hover:text-red-700"
                    disabled={submitting}
                    onClick={() => setRejectOpen(true)}
                  >
                    <XCircle className="h-4 w-4 mr-2" />
                    Reject
                  </Button>
                  <Button
                    className="bg-green-600 hover:bg-green-700 text-white"
                    disabled={submitting}
                    onClick={() => setApproveConfirmOpen(true)}
                  >
                    <CheckCircle2 className="h-4 w-4 mr-2" />
                    Approve for Gallery
                  </Button>
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Enlarged Image Preview Modal */}
      <Dialog open={!!previewMedia} onOpenChange={(open) => !open && setPreviewMedia(null)}>
        <DialogContent className="max-w-4xl p-2 bg-black/95 border-gray-800">
          <DialogHeader className="px-3 pt-2 pb-1 border-gray-800">
            <DialogTitle className="text-sm font-medium text-white">
              {previewMedia?.title || 'Preview'}
            </DialogTitle>
          </DialogHeader>
          {previewMedia?.url && (
            <div className="flex items-center justify-center p-2 max-h-[80vh]">
              <img
                src={previewMedia.url}
                alt={previewMedia.title || 'Preview'}
                className="max-h-[75vh] max-w-full object-contain rounded"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Approve Confirmation Dialog */}
      <AlertDialog open={approveConfirmOpen} onOpenChange={setApproveConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approve for Gallery Publication</AlertDialogTitle>
            <AlertDialogDescription>
              Approve &ldquo;{selectedItem?.title}&rdquo; so it becomes eligible for the Rareminds public gallery?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={submitting}
              onClick={(e) => {
                e.preventDefault()
                handleApprove()
              }}
              className="bg-green-600 hover:bg-green-700"
            >
              {submitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Confirm Approve
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reject Reason Dialog */}
      <Dialog open={rejectOpen} onOpenChange={(open) => !submitting && setRejectOpen(open)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Gallery Publication</DialogTitle>
            <DialogDescription>
              Provide a clear reason (minimum 10 characters). This will be shown to the learner.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={4}
            placeholder="Reason for rejection (min 10 characters)..."
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            disabled={submitting}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleReject}
              disabled={submitting || rejectionReason.trim().length < 10}
            >
              {submitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Confirm Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
