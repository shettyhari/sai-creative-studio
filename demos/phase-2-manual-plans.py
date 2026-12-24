def bx(x,y,w,h): return dict(x=x,y=y,w=w,h=h)
N,Y,W='#1f3a5f','#ffd23f','#ffffff'
OL,TA,CR,BR,GO,CH='#978d43','#d8b98a','#fff1da','#3b281c','#a48143','#151510'
CB,CO,CC,CD,CY='#3a1f0f','#f4971f','#fff3e0','#502707','#f2c225'
G=lambda place,blocks,ink,accent,**k: dict(dict(place=place,blocks=blocks,direction='down',align='left',valign='top',size='normal',ink=ink,accent=accent),**k)
P=[]
P.append(dict(n='C1',brand='Car',photo='14u6',W=1080,H=1350,copy='LEAVE THE STRESS BEHIND.\n\nRelax your body and refresh your mind with personalised spa therapies.\n\n• Rejuvenating Body Therapies\n• Luxurious Wellness Experiences\n• Peaceful & Serene Ambience\n\nCTA: BOOK YOUR SPA EXPERIENCE',plan=dict(
 ideas=['Let her calm face carry the message while the words rest in the shade beside her','A framed editorial portrait above a quiet text block'],idea='Let her calm face carry the message while the words rest in the shade beside her',why='The photograph already moves from shade on the left to warm light on her face',
 background=N,photo=dict(place=bx(0,0,1,1),corner='square',subject=bx(.5,.24,.45,.56),face=bx(.64,.24,.17,.15)),
 fades=[dict(side='left',colour=N,reach=.7,strength=.93),dict(side='bottom',colour=N,reach=.42,strength=.97)],panels=[],
 groups=[G(bx(.06,.2,.47,.42),['b1','b2'],W,Y,size='big',highlight='BEHIND.'),G(bx(.06,.71,.88,.13),['b3','b4','b5'],W,Y,benefits='columns',icons=['drop','flower','leaf']),G(bx(.06,.87,.6,.07),['b6'],W,Y,button='pill',buttonColour=Y)],
 logo=dict(place=bx(.06,.05,.24,.1)),lines=[])))
P.append(dict(n='C2',brand='Car',photo='pj15',W=1080,H=1080,copy='THE WORLD CAN WAIT.\n\nTake a moment to slow down, unwind and feel renewed.\n\nBOOK YOUR SPA EXPERIENCE.',plan=dict(
 ideas=['A tall window into a silent room beside a very large, slow headline','Headline on the wall itself'],idea='A tall window into a silent room beside a very large, slow headline',why='Three words and a lot of empty space make the reader pause',
 background=N,photo=dict(place=bx(.5,0,.5,1),corner='square',subject=bx(.5,.3,.5,.5)),fades=[],panels=[],
 groups=[G(bx(.06,.3,.41,.5),['b1','b2'],W,Y,size='big',highlight='WAIT.',valign='middle'),G(bx(.06,.86,.4,.08),['b3'],W,Y,button='pill',buttonColour=Y)],
 logo=dict(place=bx(.06,.05,.26,.12)),lines=[dict(kind='rule',place=bx(.06,.24,.1,.004),colour=Y)])))
P.append(dict(n='G1',brand='Gov',photo='xsdr',W=1080,H=1350,copy='Own a Premium South Indian Cafe Franchise!\n\nA scalable food franchise opportunity backed by restaurant expertise.\n\nUSP 1\nEstablished Proof of Concept\n\nUSP 2\nFully Managed FICO Model\n\nEXPANSION OPPORTUNITIES AVAILABLE\n\nCTA: BECOME A FRANCHISE PARTNER',plan=dict(
 ideas=['The evening sky holds the headline and the lit cafe becomes the promise below it','A cream card above the cafe'],idea='The evening sky holds the headline and the lit cafe becomes the promise below it',why='The sky is the calm part of this photograph and the warm doorway is where the eye ends',
 background=CH,photo=dict(place=bx(0,0,1,.76),corner='square',subject=bx(.1,.33,.9,.42),face=bx(.42,.47,.42,.12)),
 fades=[dict(side='top',colour=CH,reach=.42,strength=.72)],panels=[dict(place=bx(0,.75,1,.25),colour=CR,opacity=1,corner='square',shadow=False)],
 groups=[G(bx(.06,.05,.86,.26),['b1','b2'],CR,TA,size='big',highlight='South Indian Cafe'),G(bx(.06,.765,.62,.12),['b3','b4','b5'],BR,GO,size='quiet',benefits='ticks'),G(bx(.06,.9,.6,.06),['b6'],BR,BR,button='soft',buttonColour=BR)],
 logo=dict(place=bx(.7,.79,.24,.16)),lines=[])))
P.append(dict(n='G2',brand='Gov',photo='c6bh',W=1080,H=1350,copy='Own a Pure-Veg Cafe Franchise.\nWe Operate It!\n\nA hands-off franchise opportunity designed for business investors.\n\nUSP 1\nFully Company-Managed Outlets\n\nUSP 2\nStructured Monthly Investor Payouts\n\nCTA: APPLY FOR FRANCHISE',plan=dict(
 ideas=['The hand-over of a plate shows who does the work, under a confident cream page','Dark kitchen poster'],idea='The hand-over of a plate shows who does the work, under a confident cream page',why='The message is that the company operates it, so the working hands are the proof',
 background=CH,photo=dict(place=bx(0,0,1,1),corner='square',subject=bx(.02,.24,.96,.45),face=bx(.09,.24,.86,.2)),
 fades=[],panels=[dict(place=bx(0,0,1,.31),colour=CR,opacity=1,corner='square',shadow=False),dict(place=bx(0,.82,1,.18),colour=CH,opacity=1,corner='square',shadow=False)],
 groups=[G(bx(.06,.05,.62,.24),['b1','b2','b3'],BR,OL,highlight='Pure-Veg'),G(bx(.06,.83,.5,.12),['b4','b5'],CR,TA,benefits='ticks',valign='middle'),G(bx(.6,.85,.34,.08),['b6'],CR,TA,align='right',valign='middle',button='soft',buttonColour=TA)],
 logo=dict(place=bx(.73,.06,.21,.16)),lines=[])))
CP='Own a Café Business in Gujarat.\nLet the Company Run It.\n\nExplore a character-led family café franchise with company-managed operations.\n\nCompany-Operated Business Model\n\nLive ERP & CCTV Access\n\nFranchise Opportunities Now Open\n\nCTA: Request Business Deck'
P.append(dict(n='B1',brand='Chh',photo='bo82',W=1080,H=1350,copy=CP,plan=dict(
 ideas=['Happy families on top, and the bright floor becomes the page for the offer','Brown poster with a photo circle'],idea='Happy families on top, and the bright floor becomes the page for the offer',why='The lower half of this photograph is clean and light, so strong brown type can sit right on it',
 background=CC,photo=dict(place=bx(0,0,1,1),corner='square',subject=bx(0,.1,.6,.3),face=bx(.03,.11,.5,.17)),fades=[dict(side='bottom',colour=CC,reach=.62,strength=1)],panels=[dict(place=bx(0,.87,1,.13),colour=CB,opacity=1,corner='square',shadow=False)],
 groups=[G(bx(.06,.43,.8,.27),['b1','b2','b3'],CB,CO,size='big',highlight='Gujarat.'),G(bx(.06,.74,.88,.09),['b4','b5'],CB,CO,benefits='cards',icons=['store','screen']),G(bx(.06,.89,.88,.08),['b6','b7'],CC,CY,direction='across',valign='middle',button='pill',buttonColour=CO)],
 logo=dict(place=bx(.76,.05,.18,.14)),lines=[])))
P.append(dict(n='B2',brand='Chh',photo='7ono',W=1920,H=1080,copy=CP,plan=dict(
 ideas=['The proud operator stands beside a clear business promise','Cafe interior behind a wide card'],idea='The proud operator stands beside a clear business promise',why='Investors look for the person who will run it, so he stays in full view',
 background=CB,photo=dict(place=bx(.36,0,.64,1),corner='square',subject=bx(.62,.14,.28,.86),face=bx(.7,.15,.11,.22)),fades=[dict(side='left',colour=CB,reach=.5,strength=1)],panels=[],
 groups=[G(bx(.05,.24,.5,.4),['b1','b2','b3'],CC,CO,size='big',highlight='in Gujarat.'),G(bx(.05,.67,.42,.15),['b4','b5'],CC,CY,benefits='icons',icons=['store','screen']),G(bx(.05,.85,.5,.09),['b7','b6'],CC,CY,direction='across',button='pill',buttonColour=CO)],
 logo=dict(place=bx(.05,.06,.12,.17)),lines=[])))
AG,AO,AL,AT='#0c2311','#f48725','#fe6f27','#e4b695'
P.append(dict(n='A1',brand='Adh',photo='xvhj',W=1080,H=1350,copy='START YOUR OWN\nCAFÉ BUSINESS.\n\nPartner with Adhira & Appa to build and grow.\n\nUSP 1\nProven Café Business Model\n\nUSP 2\nEnd-to-End Business Support\n\n📍 Capital Commitment Starts from ₹70 Lakhs\n\n🛡️ ₹1.05 Lakhs Monthly Minimum Payout Protection*\n\nENQUIRE TODAY.',plan=dict(
 ideas=['Two partners share a moment while the table becomes the page','Dark poster'],idea='Two partners share a moment while the table becomes the page',why='The figures decide the sale, so they get the strongest band',
 background=AG,photo=dict(place=bx(0,0,1,.6),corner='square',subject=bx(.15,.13,.82,.36),face=bx(.36,.14,.48,.16)),fades=[dict(side='bottom',colour=AG,reach=.45,strength=1)],panels=[],
 groups=[G(bx(.06,.42,.88,.19),['b1','b2'],W,AO,size='normal',highlight='CAFÉ BUSINESS.'),G(bx(.06,.62,.88,.08),['b3','b4'],W,AO,benefits='cards',icons=['award','handshake']),G(bx(.06,.735,.88,.12),['b5','b6'],W,AO,align='left',size='normal'),G(bx(.06,.88,.5,.07),['b7'],W,AO,button='pill',buttonColour=AO)],
 logo=dict(place=bx(.06,.05,.17,.15)),lines=[])))
