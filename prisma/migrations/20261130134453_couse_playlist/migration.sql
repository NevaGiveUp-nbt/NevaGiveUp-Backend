-- CreateTable
CREATE TABLE "CoursePlaylist" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "thumbnail" TEXT,
    "thumbnailPublicId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoursePlaylist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoursePlaylistItem" (
    "playlistId" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoursePlaylistItem_pkey" PRIMARY KEY ("playlistId","enrollmentId")
);

-- CreateIndex
CREATE INDEX "CoursePlaylist_userId_updatedAt_id_idx" ON "CoursePlaylist"("userId", "updatedAt", "id");

-- CreateIndex
CREATE INDEX "CoursePlaylistItem_enrollmentId_idx" ON "CoursePlaylistItem"("enrollmentId");

-- CreateIndex
CREATE INDEX "CoursePlaylistItem_playlistId_addedAt_enrollmentId_idx" ON "CoursePlaylistItem"("playlistId", "addedAt", "enrollmentId");

-- AddForeignKey
ALTER TABLE "CoursePlaylist" ADD CONSTRAINT "CoursePlaylist_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoursePlaylistItem" ADD CONSTRAINT "CoursePlaylistItem_playlistId_fkey" FOREIGN KEY ("playlistId") REFERENCES "CoursePlaylist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoursePlaylistItem" ADD CONSTRAINT "CoursePlaylistItem_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
