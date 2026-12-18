// Common ICD-10 codes used in therapy settings (PT, OT, ST, MFT)
// This is a curated subset for quick lookup / auto-populate

export interface ICD10Entry {
  code: string;
  description: string;
}

export const ICD10_CODES: ICD10Entry[] = [
  // ── Musculoskeletal (M codes) ──
  { code: 'M54.50', description: 'Low back pain, unspecified' },
  { code: 'M54.51', description: 'Vertebrogenic low back pain' },
  { code: 'M54.59', description: 'Other low back pain' },
  { code: 'M54.2', description: 'Cervicalgia' },
  { code: 'M54.6', description: 'Pain in thoracic spine' },
  { code: 'M54.9', description: 'Dorsalgia, unspecified' },
  { code: 'M25.511', description: 'Pain in right shoulder' },
  { code: 'M25.512', description: 'Pain in left shoulder' },
  { code: 'M25.519', description: 'Pain in unspecified shoulder' },
  { code: 'M25.551', description: 'Pain in right hip' },
  { code: 'M25.552', description: 'Pain in left hip' },
  { code: 'M25.559', description: 'Pain in unspecified hip' },
  { code: 'M25.561', description: 'Pain in right knee' },
  { code: 'M25.562', description: 'Pain in left knee' },
  { code: 'M25.569', description: 'Pain in unspecified knee' },
  { code: 'M25.571', description: 'Pain in right ankle and joints of right foot' },
  { code: 'M25.572', description: 'Pain in left ankle and joints of left foot' },
  { code: 'M25.531', description: 'Pain in right wrist' },
  { code: 'M25.532', description: 'Pain in left wrist' },
  { code: 'M25.521', description: 'Pain in right elbow' },
  { code: 'M25.522', description: 'Pain in left elbow' },
  { code: 'M79.3', description: 'Panniculitis, unspecified' },
  { code: 'M79.10', description: 'Myalgia, unspecified site' },
  { code: 'M79.18', description: 'Myalgia, other site' },
  { code: 'M62.81', description: 'Muscle weakness (generalized)' },
  { code: 'M62.838', description: 'Other muscle spasm' },
  { code: 'M75.100', description: 'Unspecified rotator cuff tear or rupture of unspecified shoulder, not specified as traumatic' },
  { code: 'M75.101', description: 'Unspecified rotator cuff tear or rupture of right shoulder, not specified as traumatic' },
  { code: 'M75.102', description: 'Unspecified rotator cuff tear or rupture of left shoulder, not specified as traumatic' },
  { code: 'M75.110', description: 'Incomplete rotator cuff tear or rupture of unspecified shoulder, not specified as traumatic' },
  { code: 'M75.111', description: 'Incomplete rotator cuff tear or rupture of right shoulder, not specified as traumatic' },
  { code: 'M75.112', description: 'Incomplete rotator cuff tear or rupture of left shoulder, not specified as traumatic' },
  { code: 'M75.120', description: 'Complete rotator cuff tear or rupture of unspecified shoulder, not specified as traumatic' },
  { code: 'M75.121', description: 'Complete rotator cuff tear or rupture of right shoulder, not specified as traumatic' },
  { code: 'M75.122', description: 'Complete rotator cuff tear or rupture of left shoulder, not specified as traumatic' },
  { code: 'M23.50', description: 'Chronic instability of knee, unspecified knee' },
  { code: 'M17.11', description: 'Unilateral primary osteoarthritis, right knee' },
  { code: 'M17.12', description: 'Unilateral primary osteoarthritis, left knee' },
  { code: 'M16.11', description: 'Unilateral primary osteoarthritis, right hip' },
  { code: 'M16.12', description: 'Unilateral primary osteoarthritis, left hip' },
  { code: 'M19.011', description: 'Primary osteoarthritis, right shoulder' },
  { code: 'M19.012', description: 'Primary osteoarthritis, left shoulder' },
  { code: 'M48.061', description: 'Spinal stenosis, lumbar region without neurogenic claudication' },
  { code: 'M48.062', description: 'Spinal stenosis, lumbar region with neurogenic claudication' },
  { code: 'M48.02', description: 'Spinal stenosis, cervical region' },
  { code: 'M51.16', description: 'Intervertebral disc disorders with radiculopathy, lumbar region' },
  { code: 'M51.17', description: 'Intervertebral disc disorders with radiculopathy, lumbosacral region' },
  { code: 'M51.360', description: 'Other intervertebral disc degeneration, lumbar region with discogenic back pain only' },
  { code: 'M51.361', description: 'Other intervertebral disc degeneration, lumbar region with lower extremity pain only' },
  { code: 'M51.362', description: 'Other intervertebral disc degeneration, lumbar region with discogenic back pain and lower extremity pain' },
  { code: 'M51.369', description: 'Other intervertebral disc degeneration, lumbar region without mention of lumbar back pain or lower extremity pain' },
  { code: 'M51.370', description: 'Other intervertebral disc degeneration, lumbosacral region with discogenic back pain only' },
  { code: 'M51.371', description: 'Other intervertebral disc degeneration, lumbosacral region with lower extremity pain only' },
  { code: 'M51.372', description: 'Other intervertebral disc degeneration, lumbosacral region with discogenic back pain and lower extremity pain' },
  { code: 'M51.379', description: 'Other intervertebral disc degeneration, lumbosacral region without mention of lumbar back pain or lower extremity pain' },
  { code: 'M47.816', description: 'Spondylosis without myelopathy or radiculopathy, lumbar region' },
  { code: 'M47.812', description: 'Spondylosis without myelopathy or radiculopathy, cervical region' },

  // ── Pain (G89 codes) ──
  { code: 'G89.29', description: 'Other chronic pain' },
  { code: 'G89.4', description: 'Chronic pain syndrome' },
  { code: 'G89.11', description: 'Acute pain due to trauma' },

  // ── Neurological (G codes) ──
  { code: 'G81.90', description: 'Hemiplegia, unspecified' },
  { code: 'G81.91', description: 'Hemiplegia, right dominant' },
  { code: 'G81.92', description: 'Hemiplegia, left dominant' },
  { code: 'G81.93', description: 'Hemiplegia, right nondominant' },
  { code: 'G81.94', description: 'Hemiplegia, left nondominant' },
  { code: 'G82.20', description: 'Paraplegia, unspecified' },
  { code: 'G35.A', description: 'Relapsing-remitting multiple sclerosis' },
  { code: 'G35.B0', description: 'Primary progressive multiple sclerosis, unspecified' },
  { code: 'G35.C0', description: 'Secondary progressive multiple sclerosis, unspecified' },
  { code: 'G35.D', description: 'Multiple sclerosis, unspecified' },
  { code: 'G20.A1', description: "Parkinson's disease without dyskinesia, without mention of fluctuations" },
  { code: 'G20.A2', description: "Parkinson's disease without dyskinesia, with fluctuations" },
  { code: 'G20.B1', description: "Parkinson's disease with dyskinesia, without mention of fluctuations" },
  { code: 'G20.B2', description: "Parkinson's disease with dyskinesia, with fluctuations" },
  { code: 'G20.C', description: 'Parkinsonism, unspecified' },
  { code: 'G12.21', description: 'Amyotrophic lateral sclerosis' },
  { code: 'G30.9', description: "Alzheimer's disease, unspecified" },
  { code: 'G40.909', description: 'Epilepsy, unspecified, not intractable, without status epilepticus' },
  { code: 'G43.909', description: 'Migraine, unspecified, not intractable, without status migrainosus' },

  // ── Stroke / CVA ──
  { code: 'I63.9', description: 'Cerebral infarction, unspecified' },
  // Deficits after a stroke. I69.3- = infarction (ischemic), I69.1- = intracerebral hemorrhage,
  // I69.0- = subarachnoid hemorrhage, I69.9- = type not specified. Checked against ASHA's 2027 SLP list.
  { code: 'I69.310', description: 'Attention and concentration deficit following cerebral infarction' },
  { code: 'I69.311', description: 'Memory deficit following cerebral infarction' },
  { code: 'I69.312', description: 'Visuospatial deficit and spatial neglect following cerebral infarction' },
  { code: 'I69.313', description: 'Psychomotor deficit following cerebral infarction' },
  { code: 'I69.314', description: 'Frontal lobe and executive function deficit following cerebral infarction' },
  { code: 'I69.315', description: 'Cognitive social or emotional deficit following cerebral infarction' },
  { code: 'I69.320', description: 'Aphasia following cerebral infarction' },
  { code: 'I69.321', description: 'Dysphasia following cerebral infarction' },
  { code: 'I69.322', description: 'Dysarthria following cerebral infarction' },
  { code: 'I69.323', description: 'Fluency disorder following cerebral infarction' },
  { code: 'I69.328', description: 'Other speech and language deficits following cerebral infarction' },
  { code: 'I69.390', description: 'Apraxia following cerebral infarction' },
  { code: 'I69.391', description: 'Dysphagia following cerebral infarction' },
  { code: 'I69.392', description: 'Facial weakness following cerebral infarction' },
  { code: 'I69.393', description: 'Ataxia following cerebral infarction' },
  { code: 'I69.351', description: 'Hemiplegia following cerebral infarction, right dominant' },
  { code: 'I69.352', description: 'Hemiplegia following cerebral infarction, left dominant' },
  { code: 'I69.353', description: 'Hemiplegia following cerebral infarction, right nondominant' },
  { code: 'I69.354', description: 'Hemiplegia following cerebral infarction, left nondominant' },
  { code: 'I69.30', description: 'Unspecified sequelae of cerebral infarction' },
  { code: 'I69.398', description: 'Other sequelae of cerebral infarction' },
  { code: 'I69.110', description: 'Attention and concentration deficit following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.111', description: 'Memory deficit following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.114', description: 'Frontal lobe and executive function deficit following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.120', description: 'Aphasia following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.121', description: 'Dysphasia following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.122', description: 'Dysarthria following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.128', description: 'Other speech and language deficits following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.190', description: 'Apraxia following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.191', description: 'Dysphagia following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.192', description: 'Facial weakness following nontraumatic intracerebral hemorrhage' },
  { code: 'I69.010', description: 'Attention and concentration deficit following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.011', description: 'Memory deficit following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.014', description: 'Frontal lobe and executive function deficit following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.020', description: 'Aphasia following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.021', description: 'Dysphasia following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.022', description: 'Dysarthria following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.028', description: 'Other speech and language deficits following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.090', description: 'Apraxia following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.091', description: 'Dysphagia following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.092', description: 'Facial weakness following nontraumatic subarachnoid hemorrhage' },
  { code: 'I69.910', description: 'Attention and concentration deficit following unspecified cerebrovascular disease' },
  { code: 'I69.911', description: 'Memory deficit following unspecified cerebrovascular disease' },
  { code: 'I69.914', description: 'Frontal lobe and executive function deficit following unspecified cerebrovascular disease' },
  { code: 'I69.920', description: 'Aphasia following unspecified cerebrovascular disease' },
  { code: 'I69.921', description: 'Dysphasia following unspecified cerebrovascular disease' },
  { code: 'I69.922', description: 'Dysarthria following unspecified cerebrovascular disease' },
  { code: 'I69.928', description: 'Other speech and language deficits following unspecified cerebrovascular disease' },
  { code: 'I69.990', description: 'Apraxia following unspecified cerebrovascular disease' },
  { code: 'I69.991', description: 'Dysphagia following unspecified cerebrovascular disease' },
  { code: 'I69.992', description: 'Facial weakness following unspecified cerebrovascular disease' },

  // ── Fractures (S/M codes) ──
  { code: 'M80.00XA', description: 'Age-related osteoporosis with current pathological fracture, unspecified site, initial encounter for fracture' },
  { code: 'S72.001A', description: 'Fracture of unspecified part of neck of right femur, initial encounter for closed fracture' },
  { code: 'S72.002A', description: 'Fracture of unspecified part of neck of left femur, initial encounter for closed fracture' },
  { code: 'S42.001A', description: 'Fracture of unspecified part of right clavicle, initial encounter for closed fracture' },
  { code: 'S42.002A', description: 'Fracture of unspecified part of left clavicle, initial encounter for closed fracture' },

  // ── Balance & Falls ──
  { code: 'R26.81', description: 'Unsteadiness on feet' },
  { code: 'R26.2', description: 'Difficulty in walking, not elsewhere classified' },
  { code: 'R26.0', description: 'Ataxic gait' },
  { code: 'R26.89', description: 'Other abnormalities of gait and mobility' },
  { code: 'R29.6', description: 'Repeated falls' },
  { code: 'Z91.81', description: 'History of falling' },
  { code: 'W19.XXXA', description: 'Unspecified fall, initial encounter' },

  // ── Post-surgical / Post-op ──
  { code: 'Z96.641', description: 'Presence of right artificial hip joint' },
  { code: 'Z96.642', description: 'Presence of left artificial hip joint' },
  { code: 'Z96.651', description: 'Presence of right artificial knee joint' },
  { code: 'Z96.652', description: 'Presence of left artificial knee joint' },
  { code: 'Z87.39', description: 'Personal history of other diseases of the musculoskeletal system and connective tissue' },
  { code: 'Z47.1', description: 'Aftercare following joint replacement surgery' },
  { code: 'Z48.89', description: 'Encounter for other specified surgical aftercare' },

  // ── Speech & Language ──
  { code: 'R13.10', description: 'Dysphagia, unspecified' },
  { code: 'R13.11', description: 'Dysphagia, oral phase' },
  { code: 'R13.12', description: 'Dysphagia, oropharyngeal phase' },
  { code: 'R13.13', description: 'Dysphagia, pharyngeal phase' },
  { code: 'R13.14', description: 'Dysphagia, pharyngoesophageal phase' },
  { code: 'R13.19', description: 'Other dysphagia' },
  { code: 'R47.01', description: 'Aphasia' },
  { code: 'R47.02', description: 'Dysphasia' },
  { code: 'R47.1', description: 'Dysarthria and anarthria' },
  { code: 'R47.82', description: 'Fluency disorder in conditions classified elsewhere' },
  { code: 'R47.89', description: 'Other speech disturbances' },
  { code: 'R48.1', description: 'Agnosia' },
  { code: 'R48.2', description: 'Apraxia' },
  { code: 'G31.01', description: "Pick's disease (includes primary progressive aphasia)" },
  { code: 'G31.87', description: 'Primary progressive apraxia of speech' },
  { code: 'R48.8', description: 'Other symbolic dysfunctions' },
  { code: 'F80.0', description: 'Phonological disorder' },
  { code: 'F80.1', description: 'Expressive language disorder' },
  { code: 'F80.2', description: 'Mixed receptive-expressive language disorder' },
  { code: 'F80.81', description: 'Childhood onset fluency disorder (stuttering)' },
  { code: 'F80.82', description: 'Social pragmatic communication disorder' },
  { code: 'F80.89', description: 'Other developmental disorders of speech and language' },
  { code: 'F80.9', description: 'Developmental disorder of speech and language, unspecified' },
  { code: 'R49.0', description: 'Dysphonia' },
  { code: 'R49.21', description: 'Hypernasality' },
  { code: 'R49.22', description: 'Hyponasality' },
  { code: 'R49.8', description: 'Other voice and resonance disorders' },
  { code: 'J38.01', description: 'Paralysis of vocal cords and larynx, unilateral' },
  { code: 'J38.02', description: 'Paralysis of vocal cords and larynx, bilateral' },
  { code: 'J38.2', description: 'Nodules of vocal cords' },
  { code: 'J38.3', description: 'Other diseases of vocal cords' },

  // ── Cognitive ──
  { code: 'R41.0', description: 'Disorientation, unspecified' },
  { code: 'R41.3', description: 'Other amnesia' },
  { code: 'R41.840', description: 'Attention and concentration deficit' },
  { code: 'R41.841', description: 'Cognitive communication deficit' },
  { code: 'R41.842', description: 'Visuospatial deficit' },
  { code: 'R41.843', description: 'Psychomotor deficit' },
  { code: 'R41.844', description: 'Frontal lobe and executive function deficit' },
  { code: 'F06.70', description: 'Mild neurocognitive disorder due to known physiological condition without behavioral disturbance' },
  { code: 'G31.84', description: 'Mild cognitive impairment of uncertain or unknown etiology' },

  // ── Developmental (Pediatric) ──
  { code: 'F82', description: 'Specific developmental disorder of motor function' },
  { code: 'F84.0', description: 'Autistic disorder' },
  { code: 'F84.3', description: 'Other childhood disintegrative disorder' },
  { code: 'F84.5', description: "Asperger's syndrome" },
  { code: 'F84.8', description: 'Other pervasive developmental disorders' },
  { code: 'F84.9', description: 'Pervasive developmental disorder, unspecified' },
  { code: 'F88', description: 'Other disorders of psychological development' },
  { code: 'F89', description: 'Unspecified disorder of psychological development' },
  { code: 'F90.0', description: 'ADHD, predominantly inattentive type' },
  { code: 'F90.1', description: 'ADHD, predominantly hyperactive type' },
  { code: 'F90.2', description: 'ADHD, combined type' },
  { code: 'F90.9', description: 'ADHD, unspecified type' },
  { code: 'R62.0', description: 'Delayed milestone in childhood' },
  { code: 'R62.50', description: 'Unspecified lack of expected normal physiological development in childhood' },
  { code: 'Q67.4', description: 'Other congenital deformities of skull, face and jaw' },

  // ── Genetic / Congenital ──
  { code: 'Q90.9', description: 'Down syndrome, unspecified' },
  { code: 'Q99.2', description: 'Fragile X syndrome' },
  { code: 'Q35.1', description: 'Cleft hard palate' },
  { code: 'Q35.3', description: 'Cleft soft palate' },
  { code: 'Q35.5', description: 'Cleft hard palate with cleft soft palate' },
  { code: 'Q37.8', description: 'Unspecified cleft palate with bilateral cleft lip' },
  { code: 'Q37.9', description: 'Unspecified cleft palate with unilateral cleft lip' },

  // ── Pediatric Feeding ──
  { code: 'R63.30', description: 'Feeding difficulties, unspecified' },
  { code: 'R63.31', description: 'Pediatric feeding disorder, acute' },
  { code: 'R63.32', description: 'Pediatric feeding disorder, chronic' },
  { code: 'P92.9', description: 'Feeding problem of newborn, unspecified' },

  // ── Additional Developmental / Literacy ──
  { code: 'F80.4', description: 'Speech and language development delay due to hearing loss' },
  { code: 'F81.0', description: 'Specific reading disorder (dyslexia)' },
  { code: 'F81.81', description: 'Disorder of written expression' },
  { code: 'R48.0', description: 'Dyslexia and alexia' },
  { code: 'Z13.42', description: 'Encounter for screening for global developmental delays (milestones)' },
  { code: 'Z13.49', description: 'Encounter for screening for other developmental delays' },

  // ── Hearing-Related (impacts SLP) ──
  { code: 'H90.3', description: 'Sensorineural hearing loss, bilateral' },
  { code: 'H90.5', description: 'Unspecified sensorineural hearing loss' },
  { code: 'H90.6', description: 'Mixed conductive and sensorineural hearing loss, bilateral' },
  { code: 'H91.90', description: 'Unspecified hearing loss, unspecified ear' },

  // ── Pediatric Neuro ──
  { code: 'G80.0', description: 'Spastic quadriplegic cerebral palsy' },
  { code: 'G80.1', description: 'Spastic diplegic cerebral palsy' },
  { code: 'G80.2', description: 'Spastic hemiplegic cerebral palsy' },
  { code: 'G80.8', description: 'Other cerebral palsy' },
  { code: 'G80.9', description: 'Cerebral palsy, unspecified' },
  { code: 'G71.00', description: 'Muscular dystrophy, unspecified' },
  { code: 'G71.01', description: 'Duchenne or Becker muscular dystrophy' },
  { code: 'S06.0X0A', description: 'Concussion without loss of consciousness, initial encounter' },
  { code: 'S06.0X9A', description: 'Concussion with loss of consciousness of unspecified duration, initial encounter' },

  // ── Pediatric Orthopedic (PT) ──
  { code: 'Q66.00', description: 'Congenital talipes equinovarus, unspecified foot (clubfoot)' },
  { code: 'Q66.01', description: 'Congenital talipes equinovarus, right foot (clubfoot)' },
  { code: 'Q66.02', description: 'Congenital talipes equinovarus, left foot (clubfoot)' },
  { code: 'Q65.9', description: 'Congenital deformity of hip, unspecified' },
  { code: 'M41.119', description: 'Juvenile idiopathic scoliosis, site unspecified' },

  // ── Mental Health (MFT) ──
  { code: 'F32.0', description: 'Major depressive disorder, single episode, mild' },
  { code: 'F32.1', description: 'Major depressive disorder, single episode, moderate' },
  { code: 'F32.2', description: 'Major depressive disorder, single episode, severe without psychotic features' },
  { code: 'F32.9', description: 'Major depressive disorder, single episode, unspecified' },
  { code: 'F33.0', description: 'Major depressive disorder, recurrent, mild' },
  { code: 'F33.1', description: 'Major depressive disorder, recurrent, moderate' },
  { code: 'F33.2', description: 'Major depressive disorder, recurrent severe without psychotic features' },
  { code: 'F33.9', description: 'Major depressive disorder, recurrent, unspecified' },
  { code: 'F41.0', description: 'Panic disorder' },
  { code: 'F41.1', description: 'Generalized anxiety disorder' },
  { code: 'F41.9', description: 'Anxiety disorder, unspecified' },
  { code: 'F43.10', description: 'Post-traumatic stress disorder, unspecified' },
  { code: 'F43.11', description: 'Post-traumatic stress disorder, acute' },
  { code: 'F43.12', description: 'Post-traumatic stress disorder, chronic' },
  { code: 'F43.20', description: 'Adjustment disorder, unspecified' },
  { code: 'F43.21', description: 'Adjustment disorder with depressed mood' },
  { code: 'F43.22', description: 'Adjustment disorder with anxiety' },
  { code: 'F43.23', description: 'Adjustment disorder with mixed anxiety and depressed mood' },
  { code: 'F43.25', description: 'Adjustment disorder with mixed disturbance of emotions and conduct' },
  { code: 'F60.3', description: 'Borderline personality disorder' },
  { code: 'F31.9', description: 'Bipolar disorder, unspecified' },
  { code: 'F31.30', description: 'Bipolar disorder, current episode depressed, mild or moderate severity, unspecified' },
  { code: 'F31.81', description: 'Bipolar II disorder' },
  { code: 'F42.2', description: 'Mixed obsessional thoughts and acts' },
  { code: 'F50.00', description: 'Anorexia nervosa, unspecified' },
  { code: 'F50.20', description: 'Bulimia nervosa, unspecified' },
  { code: 'F50.21', description: 'Bulimia nervosa, mild' },
  { code: 'F50.22', description: 'Bulimia nervosa, moderate' },
  { code: 'F50.23', description: 'Bulimia nervosa, severe' },
  { code: 'F50.24', description: 'Bulimia nervosa, extreme' },
  { code: 'F50.25', description: 'Bulimia nervosa, in remission' },
  { code: 'F50.810', description: 'Binge eating disorder, mild' },
  { code: 'F50.811', description: 'Binge eating disorder, moderate' },
  { code: 'F50.812', description: 'Binge eating disorder, severe' },
  { code: 'F50.813', description: 'Binge eating disorder, extreme' },
  { code: 'F50.814', description: 'Binge eating disorder, in remission' },
  { code: 'F50.819', description: 'Binge eating disorder, unspecified' },
  { code: 'F10.10', description: 'Alcohol use disorder, mild' },
  { code: 'F10.20', description: 'Alcohol use disorder, moderate or severe' },
  { code: 'F19.10', description: 'Other substance use disorder, mild' },
  { code: 'F19.20', description: 'Other substance use disorder, moderate or severe' },
  { code: 'Z63.0', description: 'Problems in relationship with spouse or partner' },
  { code: 'Z62.898', description: 'Other specified problems related to upbringing' },
  { code: 'Z62.820', description: 'Parent-biological child conflict' },
  { code: 'Z63.8', description: 'Other specified problems related to primary support group' },
  { code: 'Z65.9', description: 'Problem related to unspecified psychosocial circumstances' },
  { code: 'Z56.9', description: 'Unspecified problems related to employment' },
  { code: 'Z60.0', description: 'Problems of adjustment to life-cycle transitions' },
  { code: 'Z73.0', description: 'Burn-out' },

  // ── OT specific ──
  { code: 'G56.00', description: 'Carpal tunnel syndrome, unspecified upper limb' },
  { code: 'G56.01', description: 'Carpal tunnel syndrome, right upper limb' },
  { code: 'G56.02', description: 'Carpal tunnel syndrome, left upper limb' },
  { code: 'M65.30', description: 'Trigger finger, unspecified finger' },
  { code: 'M65.311', description: 'Trigger thumb, right thumb' },
  { code: 'M65.312', description: 'Trigger thumb, left thumb' },
  { code: 'M77.10', description: 'Lateral epicondylitis, unspecified elbow' },
  { code: 'M77.11', description: 'Lateral epicondylitis, right elbow' },
  { code: 'M77.12', description: 'Lateral epicondylitis, left elbow' },
  { code: 'S62.90XA', description: 'Unspecified fracture of unspecified hand, initial encounter for closed fracture' },

  // ── Misc / General ──
  { code: 'R53.1', description: 'Weakness' },
  { code: 'R53.81', description: 'Other malaise' },
  { code: 'R53.83', description: 'Other fatigue' },
  { code: 'M21.6X9', description: 'Other acquired deformities of unspecified foot' },
  { code: 'Z87.11', description: 'Personal history of peptic ulcer disease' },
  { code: 'Z96.1', description: 'Presence of intraocular lens' },
];

/**
 * Lookup ICD-10 description by code (case-insensitive, partial match)
 */
export function lookupICD10(code: string): ICD10Entry | undefined {
  if (!code) return undefined;
  const upper = code.toUpperCase().replace(/\s/g, '');
  return ICD10_CODES.find(e => e.code.toUpperCase().replace(/\./g, '').replace(/\s/g, '') === upper.replace(/\./g, ''))
    || ICD10_CODES.find(e => e.code.toUpperCase() === upper);
}

/** Codes offered before anything is typed when a diagnosis is missing at signing. */
const STARTER_CODES: Record<string, string[]> = {
  PT: ['M54.50', 'M25.561', 'M25.562', 'M25.511', 'M25.512', 'M62.81', 'R26.89', 'R26.81', 'Z47.1', 'I69.351'],
  OT: ['I69.351', 'I69.352', 'M62.81', 'G56.01', 'G56.02', 'R41.844', 'R41.842', 'F82', 'F84.0', 'G20.A1'],
  ST: ['I69.320', 'I69.390', 'I69.322', 'I69.391', 'R47.01', 'R48.2', 'R41.841', 'R13.12', 'F80.2', 'F80.0'],
  MFT: ['F41.1', 'F41.9', 'F43.23', 'F43.20', 'F43.10', 'F32.1', 'F33.1', 'Z63.0'],
};

export function starterDxOptions(discipline?: string): Array<{ value: string; label: string }> {
  return (STARTER_CODES[discipline || ''] || [])
    .map((code) => lookupICD10(code))
    .filter((e): e is ICD10Entry => !!e)
    .map((e) => ({ value: e.code, label: e.description }));
}

/** Everyday words → the wording the official descriptions use. */
const SEARCH_ALIASES: Record<string, string[]> = {
  cva: ['cerebral infarction', 'cerebrovascular', 'cerebral hemorrhage', 'subarachnoid hemorrhage'],
  stroke: ['cerebral infarction', 'cerebrovascular', 'cerebral hemorrhage', 'subarachnoid hemorrhage'],
  after: ['following'],
  als: ['amyotrophic lateral sclerosis'],
  ms: ['multiple sclerosis'],
  mci: ['mild cognitive impairment'],
  ppa: ['primary progressive aphasia'],
  aos: ['apraxia'],
};
const FILLER_WORDS = new Set(['of', 'the', 'a', 'an', 'to', 'due', 'from', 'post', 'and', 'with']);

/**
 * Search ICD-10 codes by code prefix or description text. Description words can come in any
 * order, and everyday words work too ("apraxia after cva").
 */
export function searchICD10(query: string, limit = 10): ICD10Entry[] {
  if (!query || query.length < 2) return [];
  const q = query.toLowerCase();
  const results: ICD10Entry[] = [];

  // Exact code match first
  for (const entry of ICD10_CODES) {
    if (entry.code.toLowerCase() === q) {
      results.push(entry);
    }
  }

  // Code prefix match
  for (const entry of ICD10_CODES) {
    if (entry.code.toLowerCase().startsWith(q) && !results.includes(entry)) {
      results.push(entry);
      if (results.length >= limit) return results;
    }
  }

  // Description match (an abbreviation like "ms" goes by its meaning below, not its letters)
  for (const entry of q in SEARCH_ALIASES ? [] : ICD10_CODES) {
    if (entry.description.toLowerCase().includes(q) && !results.includes(entry)) {
      results.push(entry);
      if (results.length >= limit) return results;
    }
  }

  // Every word somewhere in the description, in any order
  const words = q.split(/[^a-z0-9.']+/).filter((w) => w && !FILLER_WORDS.has(w));
  if (words.length === 0) return results;
  for (const entry of ICD10_CODES) {
    if (results.includes(entry)) continue;
    const text = entry.description.toLowerCase().replace('intracerebral', 'cerebral');
    if (words.every((w) => (SEARCH_ALIASES[w] || [w]).some((term) => text.includes(term)))) {
      results.push(entry);
      if (results.length >= limit) return results;
    }
  }

  return results;
}
