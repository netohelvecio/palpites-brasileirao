import vine from '@vinejs/vine'

export const seasonWrappedValidator = vine.create({
  userId: vine.string().uuid().optional(),
  dryRun: vine.boolean().optional(),
})
