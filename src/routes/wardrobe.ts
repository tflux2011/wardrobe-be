import {requireDeletionConfirmation} from '../services/deletion_confirmation';
import {beginDeletion,appendDeletion,deletionContext,deletionComplete,deletionFailed,DeletionAudit} from '../services/deletion_audit';
import { withAllowance } from '../services/usage';
import { garmentLimit, lockUser } from '../services/usage';
import { ownedPhoto, mediaId, removePrivatePhotos } from '../services/media';
import { ApiError } from '../utils/errors';
import { escapeHtml } from '../services/email_templates';
import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { EmailService } from '../services/email_service';

export const wardrobeRouter = Router();

// Ensure the user exists in the DB (since Firebase handles auth, we lazily create User records)
async function ensureUser(uid: string, email?: string | null) {
  const user = await prisma.user.findUnique({ where: { id: uid } });
  if (!user) {
    await prisma.user.create({
      data: {
        id: uid,
        email: email || null
      }
    });

    if (email) {
      try {
        const welcomeTemplate = await prisma.emailTemplate.findUnique({
          where: { id: 'welcome' }
        });
        
        const template = EmailService.resolveTemplate('welcome', welcomeTemplate);
        const subject = template.subject;
        const bodyTemplate = template.body;
        
        const renderedHtml = EmailService.interpolate(bodyTemplate, {
          userName: escapeHtml(email.split('@')[0]),
        });

        EmailService.sendEmail({
          to: email,
          subject,
          html: renderedHtml
        }).then(res => {
          console.log(`[Onboarding Welcome Email] Sent to ${email} (Mode: ${res.mode}, ID: ${res.id})`);
        }).catch(err => {
          console.error(`[Onboarding Welcome Email] Failed to send to ${email}:`, err);
        });
      } catch (err) {
        console.error('[Onboarding Welcome Email] Error rendering welcome email:', err);
      }
    }
  } else if (email && user.email !== email) {
    await prisma.user.update({
      where: { id: uid },
      data: { email }
    });
  }
}

// GET /api/wardrobe
wardrobeRouter.get('/', async (req: Request, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) return res.status(401).json({ error: 'Unauthorized' });

  try {
    await ensureUser(uid, req.user?.email);
    const dbItems = await prisma.clothingItem.findMany({
      where: { userId: uid },
      orderBy: { addedAt: 'desc' },
    });
    
    // Parse JSON string fields back to arrays
    const items = dbItems.map((item: any) => ({
      ...item,
      colors: JSON.parse(item.colors),
      occasions: JSON.parse(item.occasions),
      seasons: JSON.parse(item.seasons),
      tags: JSON.parse(item.tags),
    }));

    res.locals.recordCount=items.length;
    return res.json(items);
  } catch (error) {
    console.error('[wardrobe/get]', error);
    return res.status(500).json({ error: 'Failed to fetch wardrobe' });
  }
});

const createItemSchema = z.object({
  id: z.string().min(1).max(128).optional(), // allow client to provide id
  name: z.string().min(1).max(200),
  category: z.string().max(80),
  style: z.string().max(200),
  colors: z.array(z.string().max(120)).max(64),
  occasions: z.array(z.string().max(120)).max(64),
  seasons: z.array(z.string().max(120)).max(64),
  tags: z.array(z.string().max(120)).max(64),
  imageUrl: z.string().max(4096),
  localImagePath: z.string().max(4096).optional().default(''),
  price: z.number().nullable().optional(),
  addedAt: z.string().datetime({ offset: true }).optional(),
});

// POST /api/wardrobe
wardrobeRouter.post('/', async (req: Request, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) return res.status(401).json({ error: 'Unauthorized' });

  const parsed = createItemSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  try {
    await ensureUser(uid, req.user?.email);
    const data = parsed.data;

    const newItem=await prisma.$transaction(async tx=>{
    await lockUser(tx,uid);
    const imageUrl=await ownedPhoto(data.imageUrl,uid,tx);
    // If an ID is provided, check if it already exists to handle retries and syncing safely.
    if (data.id) {
      const existing = await tx.clothingItem.findUnique({
        where: { id: data.id }
      });
      if (existing) {
        if (existing.userId !== uid) {
          throw new ApiError(403,'Forbidden');
        }
        const updatedItem = await tx.clothingItem.update({
          where: { id: data.id },
          data: {
            name: data.name,
            category: data.category,
            style: data.style,
            colors: JSON.stringify(data.colors),
            occasions: JSON.stringify(data.occasions),
            seasons: JSON.stringify(data.seasons),
            tags: JSON.stringify(data.tags),
            imageUrl: imageUrl,
            localImagePath: data.localImagePath,
            price: data.price,
          },
        });
        return updatedItem;
      }
    }
    
    if(await tx.clothingItem.count({where:{userId:uid}})>=garmentLimit())throw new ApiError(429,'Your closet allowance is full. Your existing pieces remain available to edit or remove.',{code:'GARMENT_LIMIT',limit:garmentLimit()});
    const newItem = await tx.clothingItem.create({
      data: {
        addedAt: data.addedAt ? new Date(data.addedAt) : undefined,
        id: data.id, // optional
        userId: uid,
        name: data.name,
        category: data.category,
        style: data.style,
        colors: JSON.stringify(data.colors),
        occasions: JSON.stringify(data.occasions),
        seasons: JSON.stringify(data.seasons),
        tags: JSON.stringify(data.tags),
        imageUrl: imageUrl,
        localImagePath: data.localImagePath,
        price: data.price,
      },
    });

    return newItem;
    });

    return res.json({
      ...newItem,
      colors: JSON.parse(newItem.colors),
      occasions: JSON.parse(newItem.occasions),
      seasons: JSON.parse(newItem.seasons),
      tags: JSON.parse(newItem.tags),
    });
  } catch (error) {
    if(error instanceof ApiError)return res.status(error.statusCode).json({error:error.message,details:error.details});
    console.error('[wardrobe/create] Failed');
    return res.status(500).json({ error: 'Failed to save clothing item' });
  }
});

// POST /api/wardrobe/wear
wardrobeRouter.post('/wear', async (req: Request, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) return res.status(401).json({ error: 'Unauthorized' });

  const wearSchema = z.object({
    itemIds: z.array(z.string().max(120)).max(64),
  });

  const parsed = wearSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  const { itemIds } = parsed.data;

  try {
    await ensureUser(uid, req.user?.email);
    // Verify all items belong to this user
    const dbItems = await prisma.clothingItem.findMany({
      where: {
        id: { in: itemIds },
        userId: uid,
      },
    });

    if (dbItems.length !== itemIds.length) {
      return res.status(403).json({ error: 'Some items do not belong to you or do not exist' });
    }

    // Update lastWornAt and increment wearCount in a transaction
    const now = new Date();
    await prisma.$transaction(
      itemIds.map((id) =>
        prisma.clothingItem.update({
          where: { id },
          data: {
            lastWornAt: now,
            wearCount: { increment: 1 },
          },
        })
      )
    );

    return res.json({ success: true });
  } catch (error) {
    console.error('[wardrobe/wear]', error);
    return res.status(500).json({ error: 'Failed to record selections wear' });
  }
});

// DELETE /api/wardrobe/:id
wardrobeRouter.delete('/:id',requireDeletionConfirmation, async(req:Request,res:Response)=>{
 const uid=req.user?.uid;if(!uid)return res.status(401).json({error:'Unauthorized'});
 const id=req.params.id as string;let audit:DeletionAudit|undefined;
 try{
  audit=await beginDeletion(req,res,'ClothingItem',id);const context=audit;
  const outcome=await prisma.$transaction(async tx=>{
   await lockUser(tx,uid);await deletionContext(tx,context);
   const item=await tx.clothingItem.findUnique({where:{id}});
   if(!item||item.userId!==uid){
    await appendDeletion(context,'api_denied',{reason:item?'not_owner':'not_found'},tx);
    return {denied:item?403:404};
   }
   const beforeCount=await tx.clothingItem.count({where:{userId:uid}});
   const deleted=await tx.clothingItem.deleteMany({where:{id,userId:uid}});
   const afterCount=await tx.clothingItem.count({where:{userId:uid}});
   const targetRemaining=await tx.clothingItem.count({where:{id,userId:uid}});
   const assetId=mediaId(item.imageUrl);
   const removePhoto=!!(deleted.count&&assetId&&!await tx.clothingItem.count({where:{userId:uid,imageUrl:item.imageUrl}}));
   if(removePhoto)await tx.mediaAsset.updateMany({where:{id:assetId!,userId:uid},data:{ready:false}});
   const details={beforeCount,deletedCount:deleted.count,afterCount,targetRemaining};
   await appendDeletion(context,'api_committed',details,tx);
   return {...details,assetId,removePhoto};
  });
  if('denied' in outcome){deletionComplete(audit,{status:'denied',statusCode:outcome.denied});return res.status(outcome.denied!).json({error:outcome.denied===403?'Forbidden':'Item not found'});}
  deletionComplete(audit,{beforeCount:outcome.beforeCount,deletedCount:outcome.deletedCount,afterCount:outcome.afterCount,targetRemaining:outcome.targetRemaining});
  if(outcome.removePhoto&&outcome.assetId)try{await removePrivatePhotos(uid,[outcome.assetId]);}catch{console.error('[wardrobe/delete] Photo cleanup deferred');}
  return res.json({success:true,requestId:audit.requestId});
 }catch(error){await deletionFailed(audit,error);return res.status(500).json({error:'Could not complete clothing deletion. Please refresh before trying again.'});}
});

// GET /api/wardrobe/gaps
wardrobeRouter.get('/gaps', async (req: Request, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) return res.status(401).json({ error: 'Unauthorized' });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY is not configured' });
  }

  try {
    const dbItems = await prisma.clothingItem.findMany({
      where: { userId: uid },
    });

    if (dbItems.length === 0) {
      return res.json([]);
    }

    const wardrobeContext = dbItems.map((item: any) => ({
      name: item.name,
      category: item.category,
      colors: JSON.parse(item.colors),
      style: item.style,
      occasions: JSON.parse(item.occasions),
    }));

    const model = new GoogleGenerativeAI(apiKey).getGenerativeModel({ model: 'gemini-2.5-flash' });

    const systemPrompt = `You are an expert personal stylist. Analyze the user's wardrobe and identify exactly 3 essential missing items (Wardrobe Gaps) that would unlock many new outfit combinations based on what they already own.
For each gap, provide:
1. "missingItem": The name of the item (e.g., "Neutral Trousers")
2. "reason": A short explanation of why they need it and what it pairs with.
3. "searchQuery": A precise search query for Google Shopping (e.g., "Mens Neutral Chino Trousers").

Return the response strictly as a JSON array of objects with keys: missingItem, reason, searchQuery.`;

    const result = await withAllowance(uid,'styling',()=>model.generateContent({
      contents: [
        {
          role: 'user',
          parts: [{ text: `Wardrobe:\n${JSON.stringify(wardrobeContext, null, 2)}` }],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
      },
      systemInstruction: systemPrompt,
    }));

    const responseText = result.response.text();
    let gaps = [];
    try {
      gaps = JSON.parse(responseText);
    } catch (e) {
      console.error('Failed to parse gaps JSON', e);
    }

    return res.json(gaps);
  } catch (err) {
    if(err instanceof ApiError)return res.status(err.statusCode).json({error:err.message,details:err.details});
    console.error('[wardrobe/gaps]', err);
    return res.status(500).json({ error: 'Failed to analyze wardrobe gaps' });
  }
});

