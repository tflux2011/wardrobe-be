import { z } from 'zod';

export const ariaInput = z.object({
  occasion: z.enum(['casual','work','evening','formal','sport']),
  itemIds: z.array(z.string().min(1).max(128)).min(2).max(30),
}).strict();
export const ariaProposal = z.object({
  name: z.string().min(1).max(120),
  rationale: z.string().min(1).max(1500),
  itemIds: z.array(z.string().min(1).max(128)).min(2).max(6),
  confidence: z.number().finite().min(0).max(1),
}).strict();
export type AriaProposal = z.infer<typeof ariaProposal>;
export function validateAriaProposal(value: unknown, allowedIds: string[]) {
  const proposal = ariaProposal.parse(value);
  if(new Set(proposal.itemIds).size !== proposal.itemIds.length || proposal.itemIds.some(id=>!allowedIds.includes(id)))
    throw new Error('Proposal references an unavailable garment');
  return proposal;
}
