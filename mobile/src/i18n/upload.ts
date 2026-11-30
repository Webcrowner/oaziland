// Uploading photos and videos (`upload.*`).
export const en = {
  "upload.uploading": "Uploading… {percent}%",
  "upload.finishing": "Finishing up…",
  "upload.cancel": "Cancel",
  "upload.cancelled": "Upload cancelled.",
  "upload.failed": "Could not upload that file. Please try again.",
  "upload.unsupported": "That file type isn't supported. Use JPG, PNG or WebP photos, or MP4 or MOV videos.",
  "upload.tooLarge": "That file is {size} MB. The limit is {limit} MB.",
} as const;

export const fr: Record<keyof typeof en, string> = {
  "upload.uploading": "Envoi… {percent} %",
  "upload.finishing": "Finalisation…",
  "upload.cancel": "Annuler",
  "upload.cancelled": "Envoi annulé.",
  "upload.failed": "Impossible d'envoyer ce fichier. Veuillez réessayer.",
  "upload.unsupported": "Ce type de fichier n'est pas pris en charge. Utilisez des photos JPG, PNG ou WebP, ou des vidéos MP4 ou MOV.",
  "upload.tooLarge": "Ce fichier fait {size} Mo. La limite est de {limit} Mo.",
};
